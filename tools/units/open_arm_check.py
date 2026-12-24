"""Checks on the surrender's arm library (GH-2817). Plain numpy, reads the EXPORTED GLB.

    python tools/units/open_arm_check.py [--lib=PATH] [--overlap=K] [--abd=a,b,c,d]

`--overlap` and `--abd` are the falsifications: they rebuild the sleeves (or the hand) from the generator with
that value in place of the shipped one, and the check must then FAIL.

  closed    every part is a closed, consistently wound shell set (positions welded)
  caps      a hand <= 400 triangles; upper arm + forearm + hand + liner <= 700
  elbow     at every 5 degrees of bend from 0 to 130, no point of the ball of radius 0.84 x the elbow radius
            about the pivot is outside both sleeves, and the two sleeves cross
  fingers   no two of the four fingers and the thumb touch or cross
"""
import json
import math
import os
import struct
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import arm_parts as A  # noqa: E402
import hands as H  # noqa: E402

FIG = "sarim_rifles"
LIB = os.path.join(os.path.dirname(os.path.dirname(HERE)), "art", "parts", "hands", "open_arm_lib.glb")
BALL = 0.84
MIN_GAP_M = 0.0008


def read_glb(path):
    b = open(path, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20:20 + n])
    blob = b[20 + n + 8:]

    def acc(i):
        a = j["accessors"][i]
        v = j["bufferViews"][a["bufferView"]]
        kind = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[a["componentType"]]
        width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3}[a["type"]]
        start = v.get("byteOffset", 0) + a.get("byteOffset", 0)
        return np.frombuffer(blob, kind, a["count"] * width, start).reshape(a["count"], width)

    parts = {}
    for node in j["nodes"]:
        p = j["meshes"][node["mesh"]]["primitives"][0]
        parts[node["name"]] = (acc(p["attributes"]["POSITION"]).astype(float), acc(p["indices"]).astype(int).reshape(-1, 3))
    return parts, json.loads(j["scenes"][0]["extras"]["rl_open_arm_lib"])


def weld(V, T):
    keys = {}
    ids = np.array([keys.setdefault(tuple(np.round(p * 1e6).astype(int)), len(keys)) for p in V])
    W = np.zeros((len(keys), 3))
    W[ids] = V
    return W, ids[T]


def open_edges(V, T):
    _, T = weld(V, T)
    count = {}
    for a, b, c in T:
        for e in ((a, b), (b, c), (c, a)):
            count[e] = count.get(e, 0) + 1
    return sum(1 for (a, b), k in count.items() if k != 1 or count.get((b, a), 0) != 1)


def shells(V, T):
    """The connected shells of a welded mesh."""
    W, T = weld(V, T)
    parent = list(range(len(W)))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b, c in T:
        parent[find(a)] = find(b)
        parent[find(b)] = find(c)
    groups = {}
    for t in T:
        groups.setdefault(find(t[0]), []).append(t)
    return [(W, np.array(g)) for g in groups.values()]


def inside(P, V, T):
    """Which of the points P lie inside the closed mesh, by winding number."""
    a, b, c = (V[T[:, k]][None] - P[:, None] for k in range(3))
    la, lb, lc = (np.linalg.norm(x, axis=2) for x in (a, b, c))
    num = np.einsum("pti,pti->pt", a, np.cross(b, c))
    den = la * lb * lc + (a * b).sum(2) * lc + (b * c).sum(2) * la + (c * a).sum(2) * lb
    return np.abs((2 * np.arctan2(num, den)).sum(1) / (4 * math.pi)) > 0.5


def samples(V, T, n=8):
    """Points spread over a mesh's surface."""
    w = np.array([(i, j, n - i - j) for i in range(n + 1) for j in range(n + 1 - i)], float) / n
    return np.einsum("wk,tki->twi", w, V[T]).reshape(-1, 3)


def point_tris(P, V, T):
    """Least distance from each point to the mesh's surface (Ericson's closest point, vectorised)."""
    a, b, c = (V[T[:, k]] for k in range(3))
    ab, ac = b - a, c - a
    ap = P[:, None] - a
    d00, d01, d11 = (ab * ab).sum(1), (ab * ac).sum(1), (ac * ac).sum(1)
    d20, d21 = (ap * ab).sum(2), (ap * ac).sum(2)
    den = np.maximum(d00 * d11 - d01 * d01, 1e-30)
    v, w = (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den
    face = (v >= 0) & (w >= 0) & (v + w <= 1)
    best = np.where(face, np.linalg.norm(ap - v[..., None] * ab - w[..., None] * ac, axis=2), np.inf)
    for p0, e in ((a, ab), (a, ac), (b, c - b)):
        q = P[:, None] - p0
        t = np.clip((q * e).sum(2) / np.maximum((e * e).sum(1), 1e-30), 0, 1)
        best = np.minimum(best, np.linalg.norm(q - t[..., None] * e, axis=2))
    return best.min(1)


def ball(r, n=1200):
    k = np.arange(n) + 0.5
    z = 1 - 2 * k / n
    th = math.pi * (1 + 5 ** 0.5) * k
    s = np.sqrt(1 - z * z)
    shell = np.stack((s * np.cos(th), z, s * np.sin(th)), axis=1) * r
    return np.concatenate((shell, shell * 0.6))


def bent(V, deg):
    """The forearm on the elbow at `deg` of bend: +Y swung toward -Z, about X, at the upper arm's elbow."""
    a = math.radians(deg)
    R = np.array(((1, 0, 0), (0, math.cos(a), math.sin(a)), (0, -math.sin(a), math.cos(a))))
    return V @ R.T + (0.0, A.upper_m(FIG), 0.0)


def elbow(upper, fore):
    """(outside counts by bend, whether the sleeves cross at every bend, the number of points)."""
    P = ball(BALL * (A.SHAPES[FIG]["elbow_r"] - 0.001)) + (0.0, A.upper_m(FIG), 0.0)
    out, crossing = {}, True
    for deg in range(0, 131, 5):
        V = bent(fore[0], deg)
        out[deg] = int((~(inside(P, *upper) | inside(P, V, fore[1]))).sum())
        hit = inside(samples(V, fore[1], 4), *upper)
        crossing &= bool(hit.any() and not hit.all())
    return out, crossing, len(P)


def finger_gaps(V, T):
    """The least surface distance between each pair of digit shells (the palm excluded: they are set into it)."""
    all_ = shells(V, T)
    palm = max(all_, key=lambda s: len(s[1]))
    digits = [s for s in all_ if s is not palm]
    if len(digits) != 5:
        raise SystemExit(f"open hand: {len(digits)} digit shells, not 5")
    digits.sort(key=lambda s: s[0][np.unique(s[1])][:, 0].mean())
    gaps = []
    for i in range(5):
        for k in range(i + 1, 5):
            (V1, T1), (V2, T2) = digits[i], digits[k]
            P, Q = samples(V1, T1), samples(V2, T2)
            crossed = inside(P, V2, T2).any() or inside(Q, V1, T1).any()
            gaps.append(0.0 if crossed else float(min(point_tris(P, V2, T2).min(), point_tris(Q, V1, T1).min())))
    return gaps


def main():
    args = dict(a[2:].split("=", 1) for a in sys.argv[1:])
    parts, lib = read_glb(args.get("lib", LIB))
    fails = []

    def check(name, ok, text):
        print(f"{'ok  ' if ok else 'FAIL'} {name}: {text}")
        if not ok:
            fails.append(name)

    if "overlap" in args:
        for kind in ("upperarm", "forearm"):
            p = A.part(kind, "R", FIG, overlap=float(args["overlap"]))
            parts[f"inf_{kind}_{FIG}_R"] = (p["verts"], p["tris"])
    if "abd" in args:
        H.OPEN_ABD = tuple(float(x) for x in args["abd"].split(","))
        h = H.build("open", "R")
        parts[f"inf_hand_{FIG}_R"] = (h["verts"], h["tris"])

    bad = {n: open_edges(*p) for n, p in parts.items()}
    check("closed", not any(bad.values()), f"{len(parts)} parts, open or doubled edges {sum(bad.values())}")
    n = {k: len(p[1]) for k, p in parts.items()}
    arms = {s: sum(n[f"inf_{k}_{FIG}_{s}"] for k in ("upperarm", "forearm", "hand", "liner")) for s in "RL"}
    hand = n[f"inf_hand_{FIG}_R"]
    check("caps", max(hand, n[f"inf_hand_{FIG}_L"]) <= 400 and max(arms.values()) <= A.ARM_CAP, f"hand {hand}, arm {arms}")
    for s in "RL":
        upper, fore = parts[f"inf_upperarm_{FIG}_{s}"], parts[f"inf_forearm_{FIG}_{s}"]
        out, crossing, total = elbow(upper, fore)
        check(f"elbow {s}", not any(out.values()) and crossing,
              f"points outside both sleeves of {total} at 0/45/90/130 deg: {[out[d] for d in (0, 45, 90, 130)]}, worst {max(out.values())}; "
              f"ball radius {BALL * (A.SHAPES[FIG]['elbow_r'] - 0.001) * 1000:.1f} mm; sleeves cross at every bend: {crossing}")
    for s in "RL":
        gaps = finger_gaps(*parts[f"inf_hand_{FIG}_{s}"])
        check(f"fingers {s}", min(gaps) >= MIN_GAP_M, f"least gap between two digits {min(gaps) * 1000:.2f} mm (floor {MIN_GAP_M * 1000:.1f})")
    if fails:
        sys.exit(1)


if __name__ == "__main__":
    main()
