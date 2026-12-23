"""Cut one militia man out of the pre-motion base into a one-man GLB (GH-2802 step 1; the Observer Team, GH-2803, cuts
from the same bytes). The figure is rigid, one part to one bone, so a cut is a copy: no re-skinning, no stretch.

The man is the two subtrees `<man>_root` (living) and `<man>_death_root` (the corpse twin), by the NODE TREE. His
triangles are the ones whose joints are in those subtrees; nothing is moved, welded or recomputed. Each role mesh stays
its own mesh, the atlas is carried byte for byte, and every clip keeps his channels with the keys they had.

    python3 tools/units/militia_man_cut.py --base=BASE.glb --man=mil0 --out=ONE.glb

`militia_man_compare.py` is the check. Needs python3 with numpy.
"""
import argparse
import copy
import json
import struct

import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
BOUNDS_TYPES = ("POSITION",)


def read(raw):
    off, j, blob = 12, None, b""
    while off < len(raw):
        ln, ty = struct.unpack_from("<II", raw, off)
        chunk = raw[off + 8:off + 8 + ln]
        off += 8 + ln
        if ty == 0x4E4F534A:
            j = json.loads(chunk)
        elif ty == 0x004E4942:
            blob = bytes(chunk)
    return j, blob


class Out:
    """A fresh buffer holding only what the cut file refers to."""

    def __init__(self, j, blob):
        self.j, self.blob = j, blob
        self.bin, self.views, self.accessors = bytearray(), [], []

    def rows(self, i):
        a = self.j["accessors"][i]
        bv = self.j["bufferViews"][a["bufferView"]]
        dt, nc = CT[a["componentType"]], NC[a["type"]]
        item = np.dtype(dt).itemsize * nc
        stride = bv.get("byteStride") or item
        off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        raw = np.frombuffer(self.blob, np.uint8, (a["count"] - 1) * stride + item, off)
        rows = np.stack([raw[k * stride:k * stride + item] for k in range(a["count"])])
        return np.frombuffer(rows.tobytes(), dt).reshape(a["count"], nc)

    def view(self, data, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        bv = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)}
        if target:
            bv["target"] = target
        self.bin += data
        self.views.append(bv)
        return len(self.views) - 1

    def accessor(self, like, arr, target=None, bounds=False):
        """A new accessor with `like`'s component type and shape, holding `arr`."""
        a = self.j["accessors"][like]
        arr = np.ascontiguousarray(arr.astype(CT[a["componentType"]]))
        acc = {"bufferView": self.view(arr.tobytes(), target), "componentType": a["componentType"], "count": len(arr), "type": a["type"]}
        if bounds or "min" in a:
            acc["min"] = arr.min(0).astype(float).tolist()
            acc["max"] = arr.max(0).astype(float).tolist()
        if a.get("normalized"):
            acc["normalized"] = True
        self.accessors.append(acc)
        return len(self.accessors) - 1


def subtree(nodes, root):
    out, todo = set(), [root]
    while todo:
        k = todo.pop()
        out.add(k)
        todo += nodes[k].get("children", [])
    return out


def cut(raw, man):
    """-> (the one-man GLB's bytes, {mesh name: triangles kept})."""
    j, blob = read(raw)
    nodes = j["nodes"]
    out = Out(j, blob)
    by_name = {n.get("name"): i for i, n in enumerate(nodes)}
    roots = [by_name[f"{man}_root"], by_name[f"{man}_death_root"]]
    mine = subtree(nodes, roots[0]) | subtree(nodes, roots[1])
    skin = j["skins"][0]
    others = set(skin["joints"]) - mine
    drop = set()
    for k in others:
        drop |= subtree(nodes, k)

    keep = [i for i in range(len(nodes)) if i not in drop]
    remap = {old: new for new, old in enumerate(keep)}
    new_nodes = []
    for old in keep:
        n = copy.deepcopy(nodes[old])
        if "children" in n:
            n["children"] = [remap[c] for c in n["children"] if c in remap]
            if not n["children"]:
                del n["children"]
        new_nodes.append(n)

    slots = [s for s, node in enumerate(skin["joints"]) if node in mine]
    slot_new = {old: new for new, old in enumerate(slots)}
    new_skin = dict(skin)
    new_skin["joints"] = [remap[skin["joints"][s]] for s in slots]
    new_skin["inverseBindMatrices"] = out.accessor(skin["inverseBindMatrices"], out.rows(skin["inverseBindMatrices"])[slots])
    if "skeleton" in skin:
        new_skin["skeleton"] = remap[skin["skeleton"]]

    kept = {}
    new_meshes = copy.deepcopy(j["meshes"])
    for n in nodes:
        if "mesh" not in n:
            continue
        prim = new_meshes[n["mesh"]]["primitives"][0]
        a = prim["attributes"]
        joints = out.rows(a["JOINTS_0"]).astype(np.int64)
        weights = out.rows(a["WEIGHTS_0"])
        idx = out.rows(prim["indices"])[:, 0].astype(np.int64).reshape(-1, 3)
        his = np.array([s in slot_new for s in range(len(skin["joints"]))])
        vert_his = (his[joints] | (weights == 0)).all(1) & (weights != 0).any(1)
        tri = idx[vert_his[idx].all(1)]
        used = np.unique(tri)
        vmap = np.full(len(joints), -1)
        vmap[used] = np.arange(len(used))
        for name, acc in list(a.items()):
            data = out.rows(acc)[used]
            if name == "JOINTS_0":
                data = data.copy()
                for c in range(4):
                    data[:, c] = [slot_new.get(int(s), 0) for s in data[:, c]]
            a[name] = out.accessor(acc, data, 34962, bounds=name in BOUNDS_TYPES)
        prim["indices"] = out.accessor(prim["indices"], vmap[tri].reshape(-1, 1), 34963)
        kept[n["name"]] = len(tri)

    new_anims = []
    cache = {}
    for an in j.get("animations", []):
        channels, samplers = [], []
        for ch in an["channels"]:
            if ch["target"]["node"] not in mine:
                continue
            s = dict(an["samplers"][ch["sampler"]])
            for end in ("input", "output"):
                if s[end] not in cache:
                    cache[s[end]] = out.accessor(s[end], out.rows(s[end]))
                s[end] = cache[s[end]]
            c = copy.deepcopy(ch)
            c["sampler"] = len(samplers)
            c["target"]["node"] = remap[c["target"]["node"]]
            samplers.append(s)
            channels.append(c)
        new_anims.append({**an, "channels": channels, "samplers": samplers})

    images = copy.deepcopy(j["images"])
    for im in images:
        bv = j["bufferViews"][im["bufferView"]]
        o = bv.get("byteOffset", 0)
        im["bufferView"] = out.view(blob[o:o + bv["byteLength"]])

    g = copy.deepcopy(j)
    g["nodes"] = new_nodes
    g["meshes"] = new_meshes
    g["skins"] = [new_skin]
    g["images"] = images
    if "animations" in j:
        g["animations"] = new_anims
    for scene in g["scenes"]:
        scene["nodes"] = [remap[k] for k in scene["nodes"] if k in remap]
    g["accessors"] = out.accessors
    g["bufferViews"] = out.views
    while len(out.bin) % 4:
        out.bin.append(0)
    g["buffers"] = [{"byteLength": len(out.bin)}]
    js = json.dumps(g, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    total = 12 + 8 + len(js) + 8 + len(out.bin)
    glb = (struct.pack("<III", 0x46546C67, 2, total) + struct.pack("<II", len(js), 0x4E4F534A) + js
           + struct.pack("<II", len(out.bin), 0x004E4942) + bytes(out.bin))
    return glb, kept


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--base", required=True)
    ap.add_argument("--man", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    with open(a.base, "rb") as fh:
        glb, kept = cut(fh.read(), a.man)
    with open(a.out, "wb") as fh:
        fh.write(glb)
    print(f"[militia_man_cut] {a.man}: {sum(kept.values())} triangles {kept}, {len(glb)} bytes -> {a.out}")


if __name__ == "__main__":
    main()
