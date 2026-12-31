#!/usr/bin/env python3
"""The half-size copy of a shipped unit mesh, which a mission loads (GH-3179: the vehicles, 25 Dec 2026, and the foot teams,
civilians and wounded, 26 Dec 2026).

    python3 tools/vehicles/half_set.py <shipped.glb> <half.glb> [<shipped.glb> <half.glb> ...]

Run by `pnpm encode:meshes` (`tools/src/meshes/half-set.ts`), never by hand: the manifest records what each copy was
made from, and a copy made outside the encode step reads as stale.

The copy is the SHIPPED file (`assets/meshes/<path>`) with every picture but the metal-roughness one halved each way by
`patch_metal_glb.half_picture`. Everything else is carried byte for byte: the Draco geometry, the nodes, the extras, and
`metallic_roughness`, which the loader knows by its hash. A file with no picture is copied as it is, so every unit has a
copy and "no half-size file" is always an error.
"""
import io
import os
import shutil
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import patch_metal_glb as glb  # noqa: E402


def picture_kind(j, idx):
    """Which of the filter's three kinds a picture is. A vehicle's is named for it (`base_color`, `normal`,
    `metallic_roughness`); a foot team's need not be (`texture_0`, `bike_color`, an officer's atlas), and is read from the
    material slot that draws it. A picture that neither says is refused."""
    name = j["images"][idx].get("name") or ""
    if any(key in name for key in ("base_color", "normal", "metallic_roughness")):
        return glb._image_name(j, idx)
    slots = set()
    for m in j.get("materials", []):
        pbr = m.get("pbrMetallicRoughness", {})
        for key, ref in (("base_color", pbr.get("baseColorTexture")), ("base_color", m.get("emissiveTexture")),
                         ("normal", m.get("normalTexture")), ("metallic_roughness", pbr.get("metallicRoughnessTexture"))):
            if ref is not None and j["textures"][ref["index"]]["source"] == idx:
                slots.add(key)
    if len(slots) != 1:
        raise SystemExit(f"image {idx} {name!r}: drawn as {sorted(slots) or 'nothing'}, so there is no one way to halve it")
    return slots.pop()


def half_copy(src, dst):
    j, b = glb._read(src)
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    encoded = {}
    for idx, img in enumerate(j.get("images", [])):
        name = picture_kind(j, idx)
        if name == "metallic_roughness":
            continue
        data = glb._view_bytes(j, b, img["bufferView"])
        w, h = Image.open(io.BytesIO(data)).size
        if w % 2 or h % 2:
            raise SystemExit(f"{src}: {name} is {w}x{h}, and an odd side cannot be halved")
        encoded[idx] = (glb.half_picture(data, name), "image/jpeg")
    if encoded:
        glb._write(dst, j, b, encoded)
    else:
        shutil.copyfile(src, dst)


def main(argv):
    if not argv or len(argv) % 2:
        raise SystemExit("usage: half_set.py <shipped.glb> <half.glb> [<shipped.glb> <half.glb> ...]")
    for src, dst in zip(argv[0::2], argv[1::2]):
        half_copy(src, dst)


if __name__ == "__main__":
    main(sys.argv[1:])
