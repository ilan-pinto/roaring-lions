"""The proof of a cut militia man (GH-2802 plan section 3.2, step 1; GH-2803 cuts from the same bytes).

THE BAR, THE PAIR AND THE SCRIPT, written before any cut was made:
  pair    a one-man file against THE SAME MAN in the base `13f667ff+militia-gear`, which `militia_cell_gear.py` writes
          from `git show 13f667ff:`. Never against `13f667ff` itself (no sling) and never against the shipped file.
  bar     it is a copy, so it is exact: every vertex and every joint at 0.000 mm and every UV equal. Exact means
          equal numbers, not numbers within a tolerance. It holds at rest, in every track, and posed at every key time
          of every clip.
  literal a man is 4,023 triangles (3,469 living, 554 corpse; the sling's 100 among the living), 16 joints, 6 clips.
          These are the oracle's own numbers, read from the plan, not from the files under test.
Two failed runs stop the work (the plan): it goes back before anything else is built.

This file selects the man in the base by his JOINT NAMES. The cutter selects him by the node tree. They share no
selection code, so one cannot agree with the other by construction.

    python3 tools/units/militia_man_compare.py --base=BASE.glb --cut=ONE.glb --man=mil0

Needs python3 with numpy. Exit 0 = the pair passes.
"""
import argparse
import hashlib
import json
import struct
import sys

import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}

TRIANGLES_A_MAN = 4023
JOINTS_A_MAN = 16
CLIPS = ("down", "fire", "idle", "move", "moveFire", "wreck")


class Glb:
    def __init__(self, raw):
        if raw[:4] != b"glTF":
            raise ValueError("not a GLB")
        off = 12
        while off < len(raw):
            ln, ty = struct.unpack_from("<II", raw, off)
            chunk = raw[off + 8:off + 8 + ln]
            off += 8 + ln
            if ty == 0x4E4F534A:
                self.j = json.loads(chunk)
            elif ty == 0x004E4942:
                self.bin = bytes(chunk)

    @classmethod
    def load(cls, path):
        with open(path, "rb") as fh:
            return cls(fh.read())

    def acc(self, i):
        a = self.j["accessors"][i]
        if "sparse" in a or a.get("normalized"):
            raise ValueError("sparse or normalized accessor: not read here")
        bv = self.j["bufferViews"][a["bufferView"]]
        dt, nc = CT[a["componentType"]], NC[a["type"]]
        item = np.dtype(dt).itemsize * nc
        stride = bv.get("byteStride") or item
        off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        raw = np.frombuffer(self.bin, np.uint8, (a["count"] - 1) * stride + item, off)
        rows = np.stack([raw[k * stride:k * stride + item] for k in range(a["count"])])
        return np.frombuffer(rows.tobytes(), dt).reshape(a["count"], nc)

    def image_sha(self):
        bv = self.j["bufferViews"][self.j["images"][0]["bufferView"]]
        o = bv.get("byteOffset", 0)
        return hashlib.sha256(self.bin[o:o + bv["byteLength"]]).hexdigest()


class Man:
    """What one file holds of one man, keyed by names, so two files with different indices can be compared."""

    def __init__(self, g, man, take_all_triangles):
        j = g.j
        nodes = j["nodes"]
        self.g = g
        skin = j["skins"][0]
        self.joint_names = [nodes[k]["name"] for k in skin["joints"]]
        ibm = g.acc(skin["inverseBindMatrices"])
        self.ibm = {n: ibm[i] for i, n in enumerate(self.joint_names)}
        self.parent = {}
        for n in nodes:
            for c in n.get("children", []):
                self.parent[nodes[c]["name"]] = n.get("name")
        prefix = man + "_"
        self.nodes = {n["name"]: n for n in nodes if n.get("name", "").startswith(prefix)}
        # every mesh node's corners, triangle by triangle, in file order
        self.tris = {}
        for n in nodes:
            if "mesh" not in n:
                continue
            prims = j["meshes"][n["mesh"]]["primitives"]
            if len(prims) != 1:
                raise ValueError(f"{n['name']}: {len(prims)} primitives")
            a = prims[0]["attributes"]
            data = {k: g.acc(v) for k, v in a.items()}
            idx = g.acc(prims[0]["indices"])[:, 0].astype(np.int64).reshape(-1, 3)
            jt = data["JOINTS_0"].astype(np.int64)
            corner_names = np.array(self.joint_names)[jt[:, 0]]
            if not take_all_triangles:
                mine = np.char.startswith(corner_names, prefix)
                idx = idx[mine[idx].all(1)]
            out = {k: v[idx] for k, v in data.items() if k != "JOINTS_0"}
            # joints by name, so an index remap is allowed and a wrong bone is not
            out["JOINTS_0"] = np.where(data["WEIGHTS_0"][idx] != 0, np.array(self.joint_names)[jt[idx]], "")
            out["extras"] = n.get("extras")
            self.tris[n["name"]] = out
        self.clips = {}
        for an in j.get("animations", []):
            tracks = {}
            for ch in an["channels"]:
                name = nodes[ch["target"]["node"]]["name"]
                if not name.startswith(prefix):
                    continue
                s = an["samplers"][ch["sampler"]]
                tracks[(name, ch["target"]["path"])] = (g.acc(s["input"]), g.acc(s["output"]), s.get("interpolation", "LINEAR"))
            self.clips[an["name"]] = tracks


def quat_matrix(q):
    x, y, z, w = q / np.linalg.norm(q)
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def sample(times, values, t, interp):
    times = times[:, 0].astype(float)
    values = values.astype(float)
    if t <= times[0]:
        return values[0]
    if t >= times[-1]:
        return values[-1]
    k = int(np.searchsorted(times, t, side="right"))
    a, b = values[k - 1], values[k]
    if interp == "STEP":
        return a
    f = (t - times[k - 1]) / (times[k] - times[k - 1])
    if len(a) == 4 and np.dot(a, b) < 0:
        b = -b
    return a + (b - a) * f


def posed(man, tracks, t):
    """(joint world positions, skinned corner positions per mesh) at time t, from this file's own nodes and tracks."""
    cache = {}

    def world(name):
        if name in cache:
            return cache[name]
        n = man.all_nodes[name]
        trs = []
        for path, key, default in (("translation", "translation", [0, 0, 0]), ("rotation", "rotation", [0, 0, 0, 1]), ("scale", "scale", [1, 1, 1])):
            if (name, path) in tracks:
                trs.append(sample(*tracks[(name, path)][:2], t, tracks[(name, path)][2]))
            else:
                trs.append(np.array(n.get(key, default), float))
        m = np.eye(4)
        m[:3, :3] = quat_matrix(trs[1]) * trs[2]
        m[:3, 3] = trs[0]
        p = man.parent.get(name)
        cache[name] = world(p) @ m if p else m
        return cache[name]

    joints = [n for n in man.joint_names if n in man.nodes]
    jw = np.array([world(n)[:3, 3] for n in joints])
    skin = {n: world(n) @ man.ibm[n].reshape(4, 4).T.astype(float) for n in joints}
    verts = {}
    for mesh, tri in man.tris.items():
        P = tri["POSITION"].reshape(-1, 3).astype(float)
        W = tri["WEIGHTS_0"].reshape(-1, 4).astype(float)
        J = tri["JOINTS_0"].reshape(-1, 4)
        out = np.zeros_like(P)
        for slot in range(4):
            for name in np.unique(J[:, slot]):
                if name == "":
                    continue
                sel = J[:, slot] == name
                M = skin[name]
                out[sel] += W[sel, slot:slot + 1] * (P[sel] @ M[:3, :3].T + M[:3, 3])
        verts[mesh] = out
    return joints, jw, verts


def compare(base, cut, man):
    """-> list of failures (empty = the pair passes) and a dict of what was read."""
    A = Man(base, man, take_all_triangles=False)
    B = Man(cut, man, take_all_triangles=True)
    A.all_nodes = {n["name"]: n for n in base.j["nodes"]}
    B.all_nodes = {n["name"]: n for n in cut.j["nodes"]}
    bad = []
    read = {}

    def need(ok, what):
        if not ok:
            bad.append(what)
        return ok

    for label, M in (("base", A), ("cut", B)):
        n = sum(len(t["POSITION"]) for t in M.tris.values())
        need(n == TRIANGLES_A_MAN, f"{label}: {n} triangles, a man is {TRIANGLES_A_MAN}")
        need(len(M.nodes) == JOINTS_A_MAN, f"{label}: {len(M.nodes)} nodes named {man}_*, a man has {JOINTS_A_MAN} joints")
        need(tuple(sorted(M.clips)) == CLIPS, f"{label}: clips {sorted(M.clips)}")
    need(sorted(B.joint_names) == sorted(B.nodes), f"cut: its skin holds joints that are not {man}'s")
    others = [n["name"] for n in cut.j["nodes"] if n.get("name", "").startswith("mil") and not n["name"].startswith(man + "_")]
    need(not others, f"cut: still holds {others[:3]}")
    need(base.image_sha() == cut.image_sha(), "the atlas bytes differ")
    if not need(sorted(A.tris) == sorted(B.tris), f"meshes: base {sorted(A.tris)} cut {sorted(B.tris)}"):
        return bad, read

    for mesh in sorted(A.tris):
        a, b = A.tris[mesh], B.tris[mesh]
        need(a["extras"] == b["extras"], f"{mesh}: extras differ")
        for attr in sorted(set(a) | set(b) - {"extras"}):
            if attr == "extras":
                continue
            if not need(attr in a and attr in b and a[attr].shape == b[attr].shape, f"{mesh}.{attr}: shape differs"):
                continue
            if attr == "JOINTS_0":
                need(bool((a[attr] == b[attr]).all()), f"{mesh}: a corner is on another joint")
                continue
            d = np.abs(a[attr].astype(float) - b[attr].astype(float)).max() if a[attr].size else 0.0
            unit = f"{d * 1000:.6f} mm" if attr == "POSITION" else f"{d:.3g}"
            need(d == 0.0, f"{mesh}.{attr}: differs by up to {unit}")

    need(sorted(A.nodes) == sorted(B.nodes), "joint names differ")
    for name in sorted(set(A.nodes) & set(B.nodes)):
        for key in ("translation", "rotation", "scale", "matrix", "extras"):
            need(A.nodes[name].get(key) == B.nodes[name].get(key), f"{name}: rest {key} differs")
        need(A.parent.get(name) == B.parent.get(name), f"{name}: parent {A.parent.get(name)} / {B.parent.get(name)}")
        if name in A.ibm and name in B.ibm:
            need(bool((A.ibm[name] == B.ibm[name]).all()), f"{name}: inverse bind matrix differs")

    keys = 0
    worst_joint = worst_vertex = 0.0
    for clip in sorted(set(A.clips) & set(B.clips)):
        ta, tb = A.clips[clip], B.clips[clip]
        if not need(sorted(ta) == sorted(tb), f"{clip}: track list differs ({len(ta)} / {len(tb)})"):
            continue
        for k in sorted(ta):
            same = ta[k][2] == tb[k][2] and all(x.shape == y.shape and bool((x == y).all()) for x, y in zip(ta[k][:2], tb[k][:2]))
            need(same, f"{clip} {k[0]}.{k[1]}: keys differ")
        times = np.unique(np.concatenate([v[0][:, 0] for v in ta.values()]))
        for t in times:
            try:
                na, ja, va = posed(A, ta, float(t))
                nb, jb, vb = posed(B, tb, float(t))
            except KeyError as e:
                need(False, f"{clip}: cannot pose, no joint {e}")
                break
            order = [nb.index(n) for n in na if n in nb]
            if len(order) != len(na):
                need(False, f"{clip}: joint sets differ")
                break
            worst_joint = max(worst_joint, float(np.abs(ja - jb[order]).max()))
            for mesh in va:
                if va[mesh].shape == vb[mesh].shape and va[mesh].size:
                    worst_vertex = max(worst_vertex, float(np.abs(va[mesh] - vb[mesh]).max()))
            keys += 1
    need(keys > 0, "no key time was posed")
    need(worst_joint == 0.0, f"posed joints differ by up to {worst_joint * 1000:.6f} mm")
    need(worst_vertex == 0.0, f"posed vertices differ by up to {worst_vertex * 1000:.6f} mm")
    read.update(triangles=sum(len(t["POSITION"]) for t in B.tris.values()), joints=len(B.nodes), clips=len(B.clips), key_times=keys,
                posed_joint_mm=worst_joint * 1000, posed_vertex_mm=worst_vertex * 1000)
    return bad, read


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--base", required=True)
    ap.add_argument("--cut", required=True)
    ap.add_argument("--man", required=True)
    a = ap.parse_args(argv)
    bad, read = compare(Glb.load(a.base), Glb.load(a.cut), a.man)
    for line in bad[:40]:
        print(f"FAIL {line}")
    if bad:
        print(f"{a.man}: {len(bad)} failures")
        return 1
    print(f"{a.man}: PASS {read['triangles']} triangles, {read['joints']} joints, {read['clips']} clips, {read['key_times']} key times; "
          f"posed joints {read['posed_joint_mm']:.3f} mm, posed vertices {read['posed_vertex_mm']:.3f} mm, UVs equal")
    return 0


if __name__ == "__main__":
    sys.exit(main())
