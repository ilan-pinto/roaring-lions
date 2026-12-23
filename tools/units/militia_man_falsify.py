"""The proof's own falsification: one small damage at a time to a good cut, and `militia_man_compare.py` must go red.

    python3 tools/units/militia_man_falsify.py --base=BASE.glb --cut=ONE.glb --man=mil0

Exit 0 = the good pair passed AND every damaged one failed.
"""
import argparse
import json
import struct
import sys

import numpy as np

import militia_man_compare as C


def parts(raw):
    ln = struct.unpack_from("<I", raw, 12)[0]
    j = json.loads(raw[20:20 + ln])
    return j, bytearray(raw[28 + ln:])


def pack(j, blob):
    js = json.dumps(j, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    return (struct.pack("<III", 0x46546C67, 2, 28 + len(js) + len(blob)) + struct.pack("<II", len(js), 0x4E4F534A) + js
            + struct.pack("<II", len(blob), 0x004E4942) + bytes(blob))


def offset(j, acc):
    a = j["accessors"][acc]
    return j["bufferViews"][a["bufferView"]].get("byteOffset", 0) + a.get("byteOffset", 0)


def mesh(j, name):
    node = next(n for n in j["nodes"] if n.get("name") == name)
    return j["meshes"][node["mesh"]]["primitives"][0]


def add_float(blob, at, delta):
    v = np.frombuffer(bytes(blob[at:at + 4]), np.float32)[0]
    blob[at:at + 4] = np.float32(v + delta).tobytes()


def vertex(j, blob):
    add_float(blob, offset(j, mesh(j, "uniform")["attributes"]["POSITION"]), 0.00001)  # 0.01 mm, one vertex, one axis


def uv(j, blob):
    add_float(blob, offset(j, mesh(j, "face")["attributes"]["TEXCOORD_0"]), 1.0 / 2048)  # one texel


def triangle(j, blob):
    j["accessors"][mesh(j, "boot")["indices"]]["count"] -= 3


def rest_joint(j, blob):
    node = next(n for n in j["nodes"] if n.get("name", "").endswith("_head"))
    t = node.get("translation", [0, 0, 0])
    node["translation"] = [t[0], t[1] + 0.00001, t[2]]


def key(j, blob):
    an = next(a for a in j["animations"] if a["name"] == "move")
    s = an["samplers"][0]
    add_float(blob, offset(j, s["output"]), 0.001)


def bone(j, blob):
    a = mesh(j, "weapon")["attributes"]
    at = offset(j, a["JOINTS_0"])
    blob[at] = (blob[at] + 1) % len(j["skins"][0]["joints"])


def atlas(j, blob):
    bv = j["bufferViews"][j["images"][0]["bufferView"]]
    blob[bv.get("byteOffset", 0) + bv["byteLength"] // 2] ^= 1


DAMAGE = (("one vertex 0.01 mm", vertex), ("one UV one texel", uv), ("one triangle fewer", triangle),
          ("one rest joint 0.01 mm", rest_joint), ("one key of move", key), ("one corner on another bone", bone),
          ("one atlas byte", atlas))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--base", required=True)
    ap.add_argument("--cut", required=True)
    ap.add_argument("--man", required=True)
    a = ap.parse_args(argv)
    base = C.Glb.load(a.base)
    with open(a.cut, "rb") as fh:
        good = fh.read()
    bad, _ = C.compare(base, C.Glb(good), a.man)
    print(f"undamaged: {'PASS' if not bad else 'FAIL'}")
    ok = not bad
    for label, damage in DAMAGE:
        j, blob = parts(good)
        damage(j, blob)
        bad, _ = C.compare(base, C.Glb(pack(j, blob)), a.man)
        print(f"{'red  ' if bad else 'GREEN'} {label}: {bad[0] if bad else 'the check did not see it'}" + (f" (+{len(bad) - 1})" if len(bad) > 1 else ""))
        ok = ok and bool(bad)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
