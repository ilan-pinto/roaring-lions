#!/usr/bin/env python3
"""The colour-profile check (GH-3007), with a constructed failing input for each way it can go red. Plain python3.

    python3 tools/test_image_profile.py

The check is `validate_mesh_assets.check_image_profiles`. Inputs are the shipped inf_squad.glb with bytes added to its
JPEG, a PNG built here, and roots that hold nothing to read.
"""
import json
import os
import shutil
import struct
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import validate_mesh_assets as v  # noqa: E402

SHIPPED = os.path.join(v.REPO, "assets", "meshes", "inf_squad.glb")
FAILED = []


def expect(cond, what):
    print(f"  {'ok  ' if cond else 'FAIL'} {what}")
    if not cond:
        FAILED.append(what)


def write_glb(path, image):
    """A GLB that is one embedded image."""
    pad = image + b"\0" * (-len(image) % 4)
    js = json.dumps({"asset": {"version": "2.0"}, "buffers": [{"byteLength": len(pad)}],
                     "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(image)}],
                     "images": [{"bufferView": 0, "name": "base_color"}]}).encode()
    js += b" " * (-len(js) % 4)
    with open(path, "wb") as f:
        f.write(struct.pack("<4sII", b"glTF", 2, 28 + len(js) + len(pad)))
        f.write(struct.pack("<I4s", len(js), b"JSON") + js + struct.pack("<I4s", len(pad), b"BIN\0") + pad)


def app2(body):
    return b"\xff\xe2" + struct.pack(">H", len(body) + 2) + body


def main():
    js, bin_ = v._read_glb_chunks(SHIPPED)
    bv = js["bufferViews"][js["images"][0]["bufferView"]]
    jpeg = bin_[bv.get("byteOffset", 0):][:bv["byteLength"]]
    profile = app2(b"ICC_PROFILE\0\x01\x01" + b"\x07" * 480)
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + b"crc!"  # noqa: E731
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", b"\0" * 13)
    tmp = tempfile.mkdtemp(prefix="rl-profile-")
    try:
        def run(name, image, deep=False):
            root = os.path.join(tmp, name)
            os.makedirs(os.path.join(root, "vehicles") if deep else root)
            write_glb(os.path.join(root, "vehicles" if deep else "", "x.glb"), image)
            return v.check_image_profiles((root,))

        f, n = run("clean", jpeg)
        expect(f == [] and n == 1, "the shipped Rifle Squad's own JPEG is green")
        f, _ = run("icc", jpeg[:2] + profile + jpeg[2:])
        expect(len(f) == 1 and "ICC profile, 480 bytes" in f[0], "the same JPEG with a 480-byte profile is red, and names its size")
        f, _ = run("late", jpeg[:jpeg.index(b"\xff\xdb")] + profile + jpeg[jpeg.index(b"\xff\xdb"):], deep=True)
        expect(len(f) == 1, "a profile after the other headers, in a subdirectory, is red")
        f, _ = run("other", jpeg[:2] + app2(b"FPXR\0not a profile") + jpeg[2:])
        expect(f == [], "another APP2 segment is green")
        f, _ = run("scan", jpeg + b"ICC_PROFILE\0")
        expect(f == [], "the name inside the pixels is green: only headers are read")
        f, _ = run("png", png + chunk(b"iCCP", b"\x01" * 30))
        expect(len(f) == 1 and "iCCP chunk, 30 bytes" in f[0], "a PNG with an iCCP chunk is red")
        f, _ = run("png-clean", png + chunk(b"IDAT", b"iCCP"))
        expect(f == [], "a PNG without one is green")
        f, _ = run("ktx2", b"\xabKTX 20\xbb\r\n\x1a\n" + b"\0" * 68)
        expect(f == [], "a KTX2 image is green: no browser decodes it")
        f, _ = run("webp", b"RIFF\x10\0\0\0WEBPVP8X" + b"\0" * 12)
        expect(len(f) == 1 and "neither PNG, JPEG nor KTX2" in f[0], "a format the check cannot read is red")
        f, _ = run("broken", jpeg[:2] + b"\0\0" + jpeg[2:])
        expect(len(f) == 1 and "do not lead to its scan" in f[0], "a JPEG whose headers cannot be walked is red")
        os.makedirs(os.path.join(tmp, "empty"))
        for root in (os.path.join(tmp, "empty"), os.path.join(tmp, "missing")):
            f, n = v.check_image_profiles((os.path.join(tmp, "clean"), root))
            expect(len(f) == 1 and n == 1 and "nothing was checked" in f[0], f"a root with nothing in it is red ({os.path.basename(root)})")
        f, n = v.check_image_profiles([os.path.join(v.REPO, t, "meshes") for t in ("art", "assets")])
        expect(f == [] and n >= 300, f"both shipped trees are green over {n} images")
    finally:
        shutil.rmtree(tmp)
    print("colour-profile check: " + ("FAILED: " + "; ".join(FAILED) if FAILED else "every constructed input read as it should"))
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
