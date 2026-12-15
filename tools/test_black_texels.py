#!/usr/bin/env python3
"""The black-texel check (GH-1905), with a constructed failing input for each way it can go red. Plain python3.

    python3 tools/test_black_texels.py

The check is `validate_mesh_assets.check_black_texels`: a textured part with BLACK_PART_SHARE (90%) or more of its
vertices on texels whose sRGB R + G + B is under BLACK_TEXEL_SUM (6) is refused, every GLB under art/meshes and
art/parts. inf_grenadier.glb shipped its weapon that way from 22 Oct to 30 Nov 2026 (all 2,422 vertices on 0, 0, 0)
because both weapon-part exporters lost their generated image (tools/units/part_image.py says how).

Inputs, each built in BYTES and read back through the same reader the gate uses:
  1. the shipped inf_grenadier.glb, its atlas swapped for an all-black one        -> red (and the file itself green)
  1b. the same file with only the leader's carbine tile black (one weapon of three) -> red on gre1_weapon alone
      (read as the one merged `weapon` primitive it is 33%: each weapon bone is its own part, the review of 30 Nov)
  2. a synthetic part, 100 vertices on 100 distinct texels, k of them black:
       k = 89 -> green, k = 90 -> red (the share edge)
  3. the same part with every texel (2, 2, 2), R+G+B 6 -> green; (2, 2, 1), 5 -> red (the near-black edge)
  4. two images, the material on image 1: image 0 black and 1 coloured -> green; swapped -> red
     (the part's own image is read, not `images[0]`)
  5. a textured primitive with no TEXCOORD_0 -> red (nothing passes by being skipped)
  6. a root with no textured part -> red (a check that saw nothing is not a pass)

Falsified on the implementation (one-line mutations of validate_mesh_assets.py, each run and reverted, 30 Nov 2026):
  - `share >= BLACK_PART_SHARE` -> `share > BLACK_PART_SHARE`: case 2's k = 90 green, red here;
  - `.sum(1) < BLACK_TEXEL_SUM` -> `<=`: case 3's (2, 2, 2) refused, red here;
  - the material's image -> `image(0)`: case 4 both ways, red here;
  - `out.append((name, 0, None))` -> `continue`: case 5 green, red here;
  - the `parts == 0` failure deleted: case 6 green, red here.
  - the weapon-bone grouping off (`endswith("_weapon")` -> `endswith("_weaponX")`): case 1b green, red here.
And on the tree before this branch's re-export: today's inf_grenadier.glb weapon 100% (2,422 vertices), and the three
part files (grenade_launcher, kdf_carbine, its pre_gh826 copy) 100% each, all refused; the next-worst part in
art/meshes and art/parts reads 26% (house_lod1 trim).
"""
import io
import json
import os
import shutil
import struct
import sys
import tempfile

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import validate_mesh_assets as v  # noqa: E402

REPO = os.path.dirname(HERE)
GRENADIER = os.path.join(REPO, "art", "meshes", "inf_grenadier.glb")
FAILS = []


def expect(cond, what):
    print(("ok   " if cond else "FAIL ") + what)
    if not cond:
        FAILS.append(what)


def write_glb(path, js, bin_):
    while len(bin_) % 4:
        bin_ += b"\0"
    js["buffers"] = [{"byteLength": len(bin_)}]
    jb = json.dumps(js, separators=(",", ":")).encode()
    while len(jb) % 4:
        jb += b" "
    with open(path, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(jb) + 8 + len(bin_)))
        fh.write(struct.pack("<II", len(jb), 0x4E4F534A) + jb)
        fh.write(struct.pack("<II", len(bin_), 0x004E4942) + bin_)


def append_view(js, bin_, data):
    while len(bin_) % 4:
        bin_ += b"\0"
    js.setdefault("bufferViews", []).append({"buffer": 0, "byteOffset": len(bin_), "byteLength": len(data)})
    return len(js["bufferViews"]) - 1, bin_ + data


def png(rgb):
    out = io.BytesIO()
    Image.fromarray(np.asarray(rgb, dtype=np.uint8)).save(out, "PNG")
    return out.getvalue()


def synthetic(path, texels, n_images=1, material_image=0, other=None, with_uv=True):
    """One primitive of 100 vertices (34 triangles over the first 102, so 100 distinct points; the last two repeat),
    vertex i's UV at the centre of texel (i % 10, i // 10) of a 10 x 10 image `texels` (10, 10, 3)."""
    js = {"asset": {"version": "2.0"}, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
          "materials": [{"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}],
          "textures": [{"source": material_image}], "images": []}
    bin_ = b""
    pos = np.zeros((100, 3), np.float32)
    pos[:, 0] = np.arange(100)
    uv = np.array([((i % 10 + 0.5) / 10, (i // 10 + 0.5) / 10) for i in range(100)], np.float32)
    idx = np.array([k % 100 for k in range(102)], np.uint32)
    accs, attrs = [], {}
    for name, arr, typ, ct in (("POSITION", pos, "VEC3", 5126), ("TEXCOORD_0", uv, "VEC2", 5126),
                               (None, idx, "SCALAR", 5125)):
        if name == "TEXCOORD_0" and not with_uv:
            continue
        bv, bin_ = append_view(js, bin_, arr.tobytes())
        accs.append({"bufferView": bv, "componentType": ct, "count": len(arr), "type": typ})
        if name:
            attrs[name] = len(accs) - 1
    js["accessors"] = accs
    for k in range(n_images):
        img = texels if k == material_image else (other if other is not None else texels)
        bv, bin_ = append_view(js, bin_, png(img))
        js["images"].append({"bufferView": bv, "mimeType": "image/png"})
    js["meshes"] = [{"name": "part", "primitives": [{"attributes": attrs, "indices": len(accs) - 1,
                                                       "material": 0}]}]
    write_glb(path, js, bin_)


def run(root):
    return v.check_black_texels([root])[0]


def main():
    tmp = tempfile.mkdtemp(prefix="black-texels-")
    try:
        def case(name):
            d = os.path.join(tmp, name)
            os.makedirs(d)
            return d, os.path.join(d, "part.glb")

        # 1. the shipped file, green; its atlas swapped for black, red
        d, p = case("grenadier")
        shutil.copy(GRENADIER, p)
        expect(not run(d), "1. inf_grenadier.glb as shipped: no part refused")
        js, bin_ = v._read_glb_chunks(GRENADIER)
        js = json.loads(json.dumps(js))
        for i, im in enumerate(js["images"]):
            bv = js["bufferViews"][im["bufferView"]]
            raw = bin_[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]
            hh, ww = np.asarray(Image.open(io.BytesIO(raw))).shape[:2]
            nbv, bin_ = append_view(js, bin_, png(np.zeros((hh, ww, 3))))
            js["images"][i] = {"bufferView": nbv, "mimeType": "image/png"}
        write_glb(p, js, bin_)
        f = run(d)
        expect(any("weapon" in x for x in f) and any("uniform" in x for x in f),
               f"1. inf_grenadier.glb, atlas black: weapon and uniform refused ({len(f)} failure(s))")

        # 1b. one weapon of three black: the leader's carbine tile (the atlas's middle third, which only gre1_weapon
        # samples) painted black. The importer merges every hand weapon into ONE `weapon` primitive, so read as one part
        # this is the carbine's share of the merged mesh, far under 90%: the check groups vertices by their weapon bone.
        d, p = case("one_weapon")
        js, bin_ = v._read_glb_chunks(GRENADIER)
        js = json.loads(json.dumps(js))
        im = js["images"][0]
        bv = js["bufferViews"][im["bufferView"]]
        atlas = np.asarray(Image.open(io.BytesIO(bin_[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]))
                           .convert("RGB")).copy()
        w = atlas.shape[1]
        atlas[:, w // 3:2 * w // 3] = 0
        nbv, bin_ = append_view(js, bin_, png(atlas))
        js["images"][0] = {"bufferView": nbv, "mimeType": "image/png"}
        write_glb(p, js, bin_)
        f = run(d)
        expect(any("gre1_weapon" in x for x in f) and not any("gre0_weapon" in x or "gre2_weapon" in x for x in f),
               f"1b. inf_grenadier.glb, the leader's carbine tile black: gre1_weapon refused, the launchers not "
               f"({len(f)} failure(s))")

        # 2. the share edge
        for k, red in ((89, False), (90, True)):
            t = np.full((10, 10, 3), 120, np.uint8)
            t.reshape(-1, 3)[:k] = 0
            d, p = case(f"share{k}")
            synthetic(p, t)
            share = v.black_texel_reading(p)[0][2]
            expect(bool(run(d)) == red, f"2. {k} of 100 vertices black (reads {share:.2f}): {'red' if red else 'green'}")

        # 3. the near-black edge
        for rgb, red in (((2, 2, 2), False), ((2, 2, 1), True)):
            d, p = case(f"sum{sum(rgb)}")
            synthetic(p, np.tile(np.array(rgb, np.uint8), (10, 10, 1)))
            expect(bool(run(d)) == red, f"3. every texel {rgb}, R+G+B {sum(rgb)}: {'red' if red else 'green'}")

        # 4. the material's own image, not images[0]
        black, grey = np.zeros((10, 10, 3), np.uint8), np.full((10, 10, 3), 120, np.uint8)
        d, p = case("img_ok")
        synthetic(p, grey, n_images=2, material_image=1, other=black)
        expect(not run(d), "4. image 0 black, the material on image 1 coloured: green")
        d, p = case("img_bad")
        synthetic(p, black, n_images=2, material_image=1, other=grey)
        expect(bool(run(d)), "4. image 0 coloured, the material on image 1 black: red")

        # 5. unreadable
        d, p = case("no_uv")
        synthetic(p, grey, with_uv=False)
        f = run(d)
        expect(any("could not be read" in x for x in f), "5. a textured primitive with no TEXCOORD_0: red")

        # 6. nothing read
        d = os.path.join(tmp, "empty")
        os.makedirs(d)
        f = run(d)
        expect(any("saw nothing" in x for x in f), "6. a root with no textured part: red")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if FAILS:
        print(f"\n{len(FAILS)} case(s) failed")
        sys.exit(1)
    print("\nblack-texel check: every constructed input reads as expected")


if __name__ == "__main__":
    main()
