"""The Tel Marum olive's sheet (GH-3187): beside the terebinth and today's olive, on one ground, under the game's day light.

    blender -b --factory-startup -P tools/terrain/olive_sheet.py -- --work DIR [--glb art/meshes/decor/olive_0.glb]
    python3 tools/terrain/olive_sheet.py --work DIR --png OUT.png [--links "url url"]        (numpy and pillow)

The rig is `terebinth_sheet.py`'s, the art skill's look-dev scene: sun 2.6 along the game's `SUN_DIRECTION`, sky 0.82 / pi,
the game's camera, one diffuse bounce, the Standard view to linear EXR and then three.js's ACES fit at exposure 1.0.

Tones (`--leaf`, `--bark` take palette keys): the new olive's leaves `olive.0` and bark `karst.2`. `--cands` and `--barks` add
leaf and bark candidates (the bark's read colour is measured from the trunk's own pixels); `--prev GLB --prev-name TEXT`
stands an earlier build beside the new one. The terebinth as the land
branch draws it (`scrub.1`, `karst.3`). Today's olive (`tree_0`) as the highland theme draws it (`scrub.1`, wood `dust.4`).
The men are 1.8 m boxes in the KDF uniform's `olive.1`: one a metre from the trunk on each of four sides.
"""
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from terebinth_sheet import aces, linear, palette  # noqa: E402

CLOSE, PLAY, TURN = 104.0, 15.1, 46.0  # pixels a metre
GAP = 6.6  # metres between the trees, along the screen
EL = math.asin(0.5)


def render(work, glb, leaf_key, bark_key, cands, barks, prev):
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

    def flat(name, key, rough=0.85):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (*linear(palette(key)), 1)
        b.inputs["Roughness"].default_value = rough
        b.inputs["Metallic"].default_value = 0
        return m

    def decor(path, name, leaf, bark):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        root = bpy.data.objects.new(name, None)
        sc.collection.objects.link(root)
        for o in set(bpy.data.objects) - before:
            if o.type == "MESH":
                o.data.materials.clear()
                o.data.materials.append(bark if o.get("rl_role") == "trunk" else leaf)
            if o.parent is None and o is not root:
                o.parent = root
        return root

    decor_dir = os.path.join(REPO, "art", "meshes", "decor")
    grey = flat("grey", "karst.3")
    scrub = flat("scrub", "scrub.1")
    trees = {
        "new": decor(glb, "new", flat("leaf", leaf_key), flat("bark", bark_key)),
        **({"prev": decor(prev, "prev", flat("leaf_prev", leaf_key), flat("bark_prev", bark_key))} if prev else {}),
        "terebinth": decor(os.path.join(decor_dir, "terebinth_0.glb"), "terebinth", scrub, grey),
        "today": decor(os.path.join(decor_dir, "tree_0.glb"), "today", scrub, flat("dust", "dust.4")),
    }
    bpy.ops.mesh.primitive_plane_add(size=400)
    bpy.context.object.data.materials.append(flat("ground", "karst.2", 0.95))

    men = []
    uniform = flat("uniform", "olive.1")
    for k in range(4):
        bpy.ops.mesh.primitive_cube_add(size=1)
        m = bpy.context.object
        m.scale = (0.45, 0.30, 1.8)
        m.data.materials.append(uniform)
        men.append(m)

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

    def grab(name):
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(sc.render.filepath)
        a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
        img.pixels.foreach_get(a)
        np.save(os.path.join(work, name + ".npy"), a.reshape(img.size[1], img.size[0], 4)[::-1, :, :3])
        bpy.data.images.remove(img)

    def shot(name, px, wide, high, aim_z=2.3):
        sc.render.resolution_x, sc.render.resolution_y = int(round(wide * px)), int(round(high * px))
        sc.render.resolution_percentage = 100
        cam.data.ortho_scale = max(wide, high)
        cam.location = Vector((0, 0, aim_z)) + back * 120
        cam.rotation_euler = back.to_track_quat("Z", "Y").to_euler()
        sc.render.filepath = os.path.join(work, name + ".exr")
        grab(name)

    def place(order, turn=0.0, squad=None):
        for t in list(trees.values()) + men:
            t.location = (0, 0, -1000)
        for k, name in enumerate(order):
            trees[name].location = right * ((k - (len(order) - 1) / 2) * GAP)
            trees[name].rotation_euler = (0, 0, turn)
            if name == squad:
                for j, m in enumerate(men):
                    a = j * math.pi / 2 + math.pi / 4
                    m.location = trees[name].location + Vector((math.cos(a), math.sin(a), 0.9))

    row = ["new"] + (["prev"] if prev else []) + ["terebinth", "today"]
    place(row)
    shot("close", CLOSE * 3 / len(row), len(row) * GAP, 8.4)
    place(row, squad="new")
    shot("play", PLAY, len(row) * GAP, 8.4)
    place(["new"], squad="new")
    shot("squad", 60.0, 8.0, 7.6)
    for q in range(4):
        place(["new"], q * math.pi / 2)
        shot(f"turn{q}", TURN, 7.0, 7.4)
    place(["new"])
    shot("trunk", 230.0, 3.4, 3.2, aim_z=1.5)
    # The trunk alone, as a mask: what colour the bark reads, in light and in shade, is measured from these pixels.
    white, black = bpy.data.materials.new("white"), bpy.data.materials.new("black")
    for m, v in ((white, 1.0), (black, 0.0)):
        m.use_nodes = True
        e = m.node_tree.nodes.new("ShaderNodeEmission")
        e.inputs["Color"].default_value = (v, v, v, 1)
        m.node_tree.links.new(e.outputs[0], m.node_tree.nodes["Material Output"].inputs["Surface"])
    kept, mine = {}, set(trees["new"].children_recursive)
    for o in sc.objects:
        if o.type == "MESH":
            kept[o] = list(o.data.materials)
            o.data.materials.clear()
            o.data.materials.append(white if o.get("rl_role") == "trunk" and o in mine else black)
    sc.cycles.samples = 16
    shot("trunkmask", 230.0, 3.4, 3.2, aim_z=1.5)
    sc.cycles.samples = 128
    for o, ms in kept.items():
        o.data.materials.clear()
        for m in ms:
            o.data.materials.append(m)
    # The bark candidates: the same close view of the trunk in each, measured through the same mask.
    wood = [o for o in mine if o.type == "MESH" and o.get("rl_role") == "trunk"]
    for n, key in enumerate(barks):
        for o in wood:
            o.data.materials.clear()
            o.data.materials.append(flat(f"bark{n}", key))
        shot(f"bark{n}", 230.0, 3.4, 3.2, aim_z=1.5)
    for o in wood:
        o.data.materials.clear()
        o.data.materials.append(bpy.data.materials["bark"])
    # The leaf tone candidates, each on the tree at play size with the men.
    leaves = [o for o in trees["new"].children_recursive if o.type == "MESH" and o.get("rl_role") != "trunk"]
    for n, key in enumerate(cands):
        for o in leaves:
            o.data.materials.clear()
            o.data.materials.append(flat(f"cand{n}", key))
        place(["new"], squad="new")
        shot(f"cand{n}", PLAY, 8.0, 7.6)
    for o in leaves:
        o.data.materials.clear()
        o.data.materials.append(bpy.data.materials["leaf"])
    place(["new"])
    sc.cycles.samples = 64
    cam.data.ortho_scale = 7.0
    sc.render.resolution_x = sc.render.resolution_y = int(7.0 * TURN)
    cam.location, cam.rotation_euler = (0, 0, 120), (0, 0, math.pi / 4)
    sc.render.filepath = os.path.join(work, "top.exr")
    grab("top")
    # Level with the ground, from the side: sky between the masses shows here or nowhere.
    cam.location, cam.rotation_euler = (0, -120, 2.6), (math.pi / 2, 0, 0)
    sc.render.resolution_x, sc.render.resolution_y = int(7.0 * TURN), int(5.6 * TURN)
    sc.render.filepath = os.path.join(work, "side.exr")
    grab("side")


def compose(work, png, note, links, cands, bark_key, barks, prev_name):
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont

    def panel(name):
        return Image.fromarray((aces(np.load(os.path.join(work, name + ".npy")).astype(np.float64)) * 255 + 0.5).astype(np.uint8))

    try:
        font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 22)
        small = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 16)
    except OSError:
        font = small = ImageFont.load_default()
    close, play, squad, trunk = panel("close"), panel("play"), panel("squad"), panel("trunk")
    row3 = [panel(f"turn{q}") for q in range(4)] + [panel("side"), panel("top")]
    row_names = "NEW olive_0   |   " + (prev_name + "   |   " if prev_name else "") + "terebinth_0 (6.0 m, 1,522 triangles)   |   today's olive, tree_0"
    shown = [panel(f"cand{n}") for n in range(len(cands))]
    shown = [c.resize((c.width * 4, c.height * 4), Image.NEAREST) for c in shown]
    # The bark as it reads: the trunk's own pixels in the close panel, the lightest tenth and the darker half.
    mask = (np.load(os.path.join(work, "trunkmask.npy"))[:, :, 0] > 0.9).reshape(-1)
    hexa = lambda c: "#%02X%02X%02X" % tuple(int(round(v)) for v in c)

    def read(img, key):
        px = np.asarray(img).reshape(-1, 3)[mask].astype(float)
        luma = px @ [0.2126, 0.7152, 0.0722]
        lit, shade = px[luma >= np.quantile(luma, 0.9)].mean(0), px[luma <= np.median(luma)].mean(0)
        return f"{key} ({palette(key)}): {hexa(lit)} in sun (its lightest tenth), {hexa(shade)} under the crown (its darker half)"

    bark_shots = [panel(f"bark{n}") for n in range(len(barks))]
    bark_read = [read(trunk, bark_key) + "  <- drawn"] + [read(b, key) for b, key in zip(bark_shots, barks)]
    for line in bark_read:
        print("BARK", line)
    big = play.resize((play.width * 4, play.height * 4), Image.NEAREST)
    pad, bar = 16, 34
    wide = max(close.width, play.width + big.width + pad, sum(t.width for t in row3) + 5 * pad, squad.width + trunk.width + (3 * (782 // 3 + 16) + 2 * pad if barks else 0), sum(c.width for c in shown) + 4 * pad) + 2 * pad
    high = bar * 5 + (bar + max(c.height for c in shown) + 60 + pad if shown else 0) + close.height + big.height + max(t.height for t in row3) + max(squad.height, trunk.height) + 6 * pad + 22 * (len(links) + 2)
    sheet = Image.new("RGB", (wide, high), (24, 24, 24))
    d = ImageDraw.Draw(sheet)
    y = pad
    d.text((pad, y), "GH-3187: the Tel Marum olive. Game day light (sun 2.6 from the side, sky 0.82), ACES 1.0, Cycles, one bounce. " + note, font=small, fill=(230, 230, 230))
    y += bar
    d.text((pad, y), f"Close ({close.width / (6.6 * (4 if prev_name else 3)):.0f} px a metre). Left to right: " + row_names, font=font, fill=(255, 255, 255))
    y += bar
    sheet.paste(close, (pad, y))
    y += close.height + pad
    d.text((pad, y), "Play camera (15.1 px a metre, zoom 1): as drawn, and the same pixels four times larger; the same order. Four 1.8 m men, 1 m from the new olive's trunk.", font=font, fill=(255, 255, 255))
    y += bar
    sheet.paste(play, (pad, y + (big.height - play.height) // 2))
    sheet.paste(big, (pad + play.width + pad, y))
    y += big.height + pad
    d.text((pad, y), "NEW olive all round (46 px a metre): turned 0, 90, 180, 270 degrees; level from the side; from straight above.", font=font, fill=(255, 255, 255))
    y += bar
    x = pad
    for t in row3:
        sheet.paste(t, (x, y))
        x += t.width + pad
    y += max(t.height for t in row3) + pad
    d.text((pad, y), "NEW olive with the four men (60 px a metre); the trunk and fork up close (230 px a metre).", font=font, fill=(255, 255, 255))
    y += bar
    sheet.paste(squad, (pad, y))
    sheet.paste(trunk, (pad + squad.width + pad, y))
    x = pad + squad.width + trunk.width + 2 * pad
    d.text((x, y), "Bark as it reads, from the trunk's own pixels:", font=small, fill=(230, 230, 230))
    for n, line in enumerate(bark_read):
        d.text((x, y + 22 * (n + 1)), line, font=small, fill=(230, 230, 230))
    yy = y + 22 * (len(bark_read) + 2)
    for b, key in zip(bark_shots, barks):
        b = b.resize((b.width // 3, b.height // 3), Image.LANCZOS)
        sheet.paste(b, (x, yy))
        d.text((x, yy + b.height + 4), key, font=small, fill=(230, 230, 230))
        x += b.width + pad
    y += max(squad.height, trunk.height) + pad
    if shown:
        d.text((pad, y), "Leaf tone candidates at play size (four times larger), men in the KDF uniform's olive.1: " + ", ".join(cands), font=font, fill=(255, 255, 255))
        y += bar
        x = pad
        for key, c in zip(cands, shown):
            sheet.paste(c, (x, y))
            d.rectangle([x, y + c.height + 6, x + 120, y + c.height + 50], fill=palette(key))
            d.text((x + 130, y + c.height + 18), f"{key} {palette(key)}", font=small, fill=(230, 230, 230))
            x += c.width + pad
        y += max(c.height for c in shown) + 60 + pad
    d.text((pad, y), "Reference photographs (links only; nothing downloaded or traced):", font=small, fill=(230, 230, 230))
    for link in links:
        y += 22
        d.text((pad + 12, y), link, font=small, fill=(170, 200, 230))
    os.makedirs(os.path.dirname(os.path.abspath(png)), exist_ok=True)
    sheet.save(png)
    print("wrote", png, sheet.size)


def main():
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True)
    ap.add_argument("--glb", default=os.path.join(REPO, "art", "meshes", "decor", "olive_0.glb"))
    ap.add_argument("--leaf", default="olive.0")
    ap.add_argument("--bark", default="karst.2")
    ap.add_argument("--barks", default="")
    ap.add_argument("--prev", default="")
    ap.add_argument("--prev-name", default="")
    ap.add_argument("--cands", default="")
    ap.add_argument("--png", default=None)
    ap.add_argument("--note", default="")
    ap.add_argument("--links", default="")
    args = ap.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:])
    os.makedirs(args.work, exist_ok=True)
    if args.png:
        compose(args.work, args.png, args.note, args.links.split(), [k for k in args.cands.split(",") if k], args.bark, [k for k in args.barks.split(",") if k], args.prev_name)
    else:
        render(args.work, os.path.abspath(args.glb), args.leaf, args.bark, [k for k in args.cands.split(",") if k], [k for k in args.barks.split(",") if k], os.path.abspath(args.prev) if args.prev else "")


if __name__ == "__main__":
    main()
