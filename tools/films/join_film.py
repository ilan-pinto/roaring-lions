"""Frames + words + sound -> one film (docs/cinematics/blender-films-plan.md).

    blender -b --factory-startup --python tools/films/join_film.py -- --film=first_light [--final] [--stills] [--from=DIR]

    ... -- --film=first_light --final --pack [--shots=1,2]

--pack puts each finished shot's frames into one file, <first>-<last>.mkv: the tone curve on, 10 bits a colour, near
lossless. A machine that only draws sends those back instead of its frames; the join reads either.

Runs in Blender for its Python and its text. Puts the game's tone curve on the linear frames: three.js
ACESFilmicToneMapping at exposure 1.0, then sRGB, the same sums `OutputPass` does.

The words are burned in only for the lead to judge. In the game they are drawn over the film from the locale
files, so --final writes two films: <film>.mp4 with no words, for the game, and <film>_with_words.mp4.
"""
import importlib
import json
import os
import re
import subprocess
import sys

import bpy
import numpy as np

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FPS, SIZE = 24, (1280, 720)

# three.js r186 tonemapping_pars_fragment: rows of ACESInputMat and ACESOutputMat, and the 1/0.6.
ACES_IN = np.array([[0.59719, 0.35458, 0.04823], [0.07600, 0.90834, 0.01566], [0.02840, 0.13383, 0.83777]], np.float32)
ACES_OUT = np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]], np.float32)


def game_tone(rgb):
    v = (rgb / 0.6) @ ACES_IN.T
    v = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081)
    v = np.clip(v @ ACES_OUT.T, 0, 1)
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * np.power(v, 1 / 2.4) - 0.055)


def load(path):
    img = bpy.data.images.load(path)
    img.colorspace_settings.name = "Non-Color"  # the numbers as they were written: linear
    w, h = img.size
    a = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)[::-1, :, :3]


def pack(film, src, shots):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    film = importlib.import_module(film)
    for s in shots or sorted(film.SHOTS):
        first, count = film.frames_of(s, FPS)
        frames = [os.path.join(src, f"{n:04d}.exr") for n in range(first, first + count)]
        missing = sum(not os.path.exists(f) for f in frames)
        if missing:
            print(f"PACK shot {s}: {missing} of {count} frames are not drawn yet, left out")
            continue
        out = os.path.join(src, f"{first:04d}-{first + count - 1:04d}.mkv")
        enc = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb48le", "-s", f"{SIZE[0]}x{SIZE[1]}", "-r", str(FPS), "-i", "-",
                                "-c:v", "libx264", "-profile:v", "high444", "-pix_fmt", "yuv444p10le", "-preset", "slow", "-crf", "8",
                                "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-vf", "scale=out_color_matrix=bt709", "-f", "matroska", out + ".part"], stdin=subprocess.PIPE)
        for f in frames:
            enc.stdin.write((np.clip(game_tone(load(f)), 0, 1) * 65535 + 0.5).astype("<u2").tobytes())
        enc.stdin.close()
        if enc.wait() != 0:
            raise SystemExit("ffmpeg failed")
        os.replace(out + ".part", out)
        print(f"PACK shot {s}: {out} {os.path.getsize(out) / 2 ** 20:.1f} MiB")


def frames_in(src, count):
    """Frames 1 to count with the game's tone on: from the drawn frames, or from the packed shot that holds them."""
    packs = {int(m[1]): (int(m[2]), f) for f in os.listdir(src) if (m := re.fullmatch(r"(\d{4})-(\d{4})\.mkv", f))}
    drawn = {n for n in range(1, count + 1) if os.path.exists(os.path.join(src, f"{n:04d}.exr"))}
    held = {n for a, (b, _) in packs.items() for n in range(a, b + 1)}
    missing = [n for n in range(1, count + 1) if n not in drawn | held]
    if missing:
        raise SystemExit(f"{src}: {len(missing)} of {count} frames are not here yet, the first is {missing[0]}")

    def each():
        n = 1
        while n <= count:
            if n in packs and not all(k in drawn for k in range(n, packs[n][0] + 1)):
                last, f = packs[n]
                dec = subprocess.Popen(["ffmpeg", "-v", "error", "-i", os.path.join(src, f), "-vf", "scale=in_color_matrix=bt709", "-f", "rawvideo", "-pix_fmt", "rgb48le", "-"], stdout=subprocess.PIPE)
                size = SIZE[0] * SIZE[1] * 6
                for k in range(n, last + 1):
                    raw = dec.stdout.read(size)
                    if len(raw) != size:
                        raise SystemExit(f"{f}: ends before frame {k}")
                    yield np.frombuffer(raw, "<u2").reshape(SIZE[1], SIZE[0], 3).astype(np.float32) / 65535
                dec.stdout.close()
                dec.wait()
                n = last + 1
            else:
                yield game_tone(load(os.path.join(src, f"{n:04d}.exr")))
                n += 1
    return each()


def text_plate(text, big, out, who=None):
    """White words on nothing, drawn by Blender with its own font, as coverage 0..1."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    sc.render.resolution_x, sc.render.resolution_y = SIZE
    sc.render.film_transparent = True
    sc.view_settings.view_transform = "Standard"
    sc.eevee.taa_render_samples = 16
    cu = bpy.data.curves.new("t", "FONT")
    cu.body, cu.align_x, cu.align_y = text, "CENTER", "CENTER"
    cu.size = 0.66 if big else 0.25
    if big:
        cu.space_character = 1.15
    m = bpy.data.materials.new("w")
    m.use_nodes = True
    m.node_tree.nodes.clear()
    e, o = m.node_tree.nodes.new("ShaderNodeEmission"), m.node_tree.nodes.new("ShaderNodeOutputMaterial")
    m.node_tree.links.new(e.outputs[0], o.inputs[0])
    cu.materials.append(m)
    ob = bpy.data.objects.new("t", cu)
    ob.location = (0, 1.55 if big else -2.14, 0)
    sc.collection.objects.link(ob)
    if who:  # the speaker, small, above the line
        w = cu.copy()
        w.body, w.size = who, 0.17
        name = bpy.data.objects.new("w", w)
        name.location = (0, -1.80, 0)
        sc.collection.objects.link(name)
    cam = bpy.data.objects.new("c", bpy.data.cameras.new("c"))
    cam.data.type, cam.data.ortho_scale, cam.location = "ORTHO", 9.2, (0, 0, 5)
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"
    sc.render.filepath = out
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(out)
    a = np.empty(SIZE[0] * SIZE[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(SIZE[1], SIZE[0], 4)[::-1, :, 3:4]


def main():
    args = dict((a.lstrip("-").split("=", 1) + [""])[:2] for a in sys.argv[sys.argv.index("--") + 1:])
    film, final = args["film"], "final" in args
    global SIZE
    if final:
        SIZE = (1920, 1080)
    with open(os.path.join(REPO, "tools", "films", film + ".words.json")) as f:
        spec = json.load(f)
    base = os.path.join(REPO, "art", "film-renders", film)
    src = os.path.join(base, args.get("from", "final" if final else "preview2"))
    if "pack" in args:
        pack(film, src, [int(v) for v in args["shots"].split(",")] if "shots" in args else None)
        return
    if "stills" in args:
        for n in sorted(f for f in os.listdir(src) if f.endswith(".exr") and f[0].isdigit()):
            px = (game_tone(load(os.path.join(src, n))) * 255 + 0.5).astype(np.uint8)
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{px.shape[1]}x{px.shape[0]}",
                            "-i", "-", "-update", "1", os.path.join(base, "still_" + n[:-4] + ".png")], input=px.tobytes(), check=True)
        return
    count = round(spec["seconds"] * FPS)
    frames = frames_in(src, count)
    wav = os.path.join(base, film + ".wav")
    if not os.path.exists(wav):
        raise SystemExit(f"{wav}: no sound yet; run {film}_sound.py first")
    plates = [(w["from"], w["to"], text_plate(w["text"], w.get("title", False), os.path.join(base, f"word_{i}.png"), w.get("who")))
              for i, w in enumerate(spec["words"])]
    sound = ["-af", "loudnorm=I=-16:TP=-1.5:LRA=14", "-ar", "48000", "-c:a", "aac"]
    # The final's rate is the plan's: 1.7 Mbit/s, picture and sound together (--rate= gives the picture's, in kbit/s).
    # It is encoded twice over, from a lossless copy, so that the busy dark shots get the bits the still ones can spare.
    rate = ["-b:v", args.get("rate", "1570") + "k", "-maxrate", "4000k", "-bufsize", "8000k"]
    picture = ["-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p"]

    def encoder(name):
        raw = ["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{SIZE[0]}x{SIZE[1]}", "-r", str(FPS), "-i", "-"]
        if final:
            return subprocess.Popen([*raw, "-c:v", "libx264", "-preset", "ultrafast", "-qp", "0", "-pix_fmt", "yuv420p",
                                     os.path.join(base, name + ".lossless.mkv")], stdin=subprocess.PIPE)
        return subprocess.Popen([*raw, "-i", wav, *picture, "-preset", "slow", "-crf", "19", *sound, "-b:a", "160k",
                                 "-t", str(spec["seconds"]), "-movflags", "+faststart", os.path.join(base, name)], stdin=subprocess.PIPE)

    def twice(copy):
        out, log = copy[:-len(".lossless.mkv")], copy + ".pass"
        both = ["ffmpeg", "-y", "-v", "error", "-i", copy]
        how = [*picture, "-preset", "slower", *rate, "-passlogfile", log]
        subprocess.run([*both, *how, "-pass", "1", "-an", "-f", "null", os.devnull], check=True)
        subprocess.run([*both, "-i", wav, "-map", "0:v", "-map", "1:a", *how, "-pass", "2", *sound, "-b:a", "128k",
                        "-t", str(spec["seconds"]), "-movflags", "+faststart", out], check=True)
        for f in (copy, log + "-0.log", log + "-0.log.mbtree"):
            os.remove(f)
        return out
    enc = encoder(film + ("_with_words.mp4" if final else "_preview.mp4"))
    clean = encoder(film + ".mp4") if final else None

    def eight(px):
        return (np.clip(px, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes()
    for n, px in enumerate(frames, 1):
        t = (n - 0.5) / FPS
        fade = 1.0
        for a, b, ease in spec["fades"]:  # from black, or to it
            k = min(1.0, max(0.0, (t - a) / (b - a)))
            fade *= k if ease == "in" else 1 - k
        px = px * fade
        if clean:
            clean.stdin.write(eight(px))
        for a, b, plate in plates:
            k = min(1.0, max(0.0, (t - a) / 0.35), max(0.0, (b - t) / 0.35))
            if a <= t <= b and k > 0:
                shade = np.zeros_like(plate)
                shade[2:, 2:] = plate[:-2, :-2]
                px = px * (1 - 0.75 * k * shade)
                px = px * (1 - k * plate) + k * plate * 0.93
        enc.stdin.write(eight(px))
    for e in filter(None, (enc, clean)):
        e.stdin.close()
        if e.wait() != 0:
            raise SystemExit("ffmpeg failed")
        print(f"FILM {twice(e.args[-1]) if final else e.args[-1]}")


if __name__ == "__main__":
    main()
