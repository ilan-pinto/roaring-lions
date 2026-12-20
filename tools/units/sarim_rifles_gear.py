"""sarim_rifles' base gear on today's rigid body (GH-2690, the lead's option A, 20 Dec 2026): a webbing belt, a harness of two
shoulder straps and a rifle sling, built as ONE `webbing` role mesh on the team's one baked material, and the chest rig and the
two hip pouches PAINTED onto the body's own atlas texels. Nothing else on the body is touched.

    python3 tools/units/sarim_rifles_gear.py            # writes art/meshes/sarim_rifles.glb (pre-motion, gear grafted)
    pnpm motion:meshes -- --id=sarim_rifles --base=13f667ff+sarim-gear   # reads that file; the pass refuses a second run
    pnpm gait:meshes -- --id=sarim_rifles
    pnpm encode:meshes

Needs python3 with numpy and Pillow (as `tools/test_black_texels.py` does); no Blender.

Why a graft on bytes. The Meshy source `art/meshy/militia-cell-*-01a0f30b/model.glb` is not in the tree (the importer
`import_meshy_crew_team.py` cannot run), but the importer's own output is: `rl_motion.base` is `13f667ff`, the file BEFORE the
motion pass, and the motion and gait passes reproduce every shipped clip from it to 0.000 mm (measured, GH-2690 sheet, section 1).
So this module starts from `git show 13f667ff:art/meshes/sarim_rifles.glb`, always, and a re-run is a re-run of the whole chain.

Frame. The three men are one clone (identical local vertices, one shared UV set: the three men's uniform islands overlap texel for
texel, measured), each standing on his own slot. A figure's frame is the world frame less his root's (x, z): f = +x forward,
l = +z (his LEFT is +z, his right -z), u = +y.

Real sizes (the plan, section 12; no part is enlarged):
  belt        45 mm wide, 6 mm of webbing, a 50 x 42 x 5 mm buckle plate at the front
  harness     38 mm webbing, 3 mm thick, from the chest rig's top corners over each shoulder, down the back to a yoke plate
  sling       28 mm canvas, 3 mm thick, 50 mm of sag, rear swivel 0.05 m and forend swivel 0.58 m from the butt
  chest rig   painted: four 62 mm AK magazine pockets with 6 mm webbing between, a 300 x 180 mm panel, flaps 85 mm tall
  hip pouches painted: two 70 x 90 mm utility pouches under the belt, a hand's width either side of the buckle

Binding: rigid, one part to one bone, no weights: the belt on `pelvis`, the harness on `spine`, the sling on the joint the rifle
is bound to in the pre-motion file (`forearm_R`; the motion pass moves a `webbing` vertex on it to the weapon bone with the rifle).
The mesh is named `webbing` (role `webbing`), which is what makes GH-2658's `BACK_GEAR` judge it in the death clips.

Colour: one 2048 x 2048 atlas. The body's finished bake keeps every texel of its 2048 x 1024 in the TOP half (v -> v / 2, nothing
resampled); the gear's flat colours are 16 px blocks in the bottom half, from `data/palette.json`. The painting is a projection
paint: every texel of a trunk triangle takes its 3D position from the triangle, and a texel inside the rig's footprint on the body
(arc length across the chest, height) is painted. No `mathutils.noise`; the weave and wear are a hand-rolled integer hash.
"""
import json
import math
import os
import struct
import subprocess
import sys
import io

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
BASE_REV = "13f667ff"
OUT = os.path.join(REPO, "art", "meshes", "sarim_rifles.glb")
MEN = ("sar0", "sar1", "sar2")
ATLAS = 2048
JPEG_QUALITY = 90

# ---- real sizes, metres ----------------------------------------------------------------------------------------------
BELT_Y = (0.915, 0.960)          # 45 mm of webbing, at the iliac crest of a 1.70 m man
BELT_THICK = 0.006
BELT_STANDOFF = 0.008            # over the shirt's hem (the waist band choice: see the module note in the commit)
BELT_COLUMNS = 48
BUCKLE = (0.050, 0.042, 0.005)   # tangential, height, radial
STRAP_W = 0.038
STRAP_T = 0.003
STRAP_STANDOFF = 0.003
STRAP_L = 0.115                  # lateral offset of each strap from the spine's line, at the chest
SLING_W = 0.028
SLING_T = 0.003
SLING_SAG = 0.050
SLING_REAR = 0.05                # metres from the butt
SLING_FRONT = 0.58

# chest rig, painted (arc length s across the front from his centre line, u height)
RIG_POCKET_W = 0.062
RIG_GAP = 0.006
RIG_POCKETS = 4
RIG_U = (1.10, 1.25)             # the four pockets' body, 150 mm
RIG_FLAP_U = (1.17, 1.265)       # the flap, 95 mm, standing 15 mm over the pocket's top
RIG_PANEL_PAD = 0.017
HIP_POUCH_W = 0.070
HIP_POUCH_U = (0.835, 0.925)     # 90 mm, its top under the belt
HIP_POUCH_S = (0.095, 0.165)     # arc length from the centre line, each side

# atlas gear blocks: name -> (column, row) of BLOCK_PX squares from the bottom half's top-left, palette (ramp, index)
BLOCK_PX = 16
GEAR_TEXELS = {
    "belt": ((0, 0), ("olive", 2)),
    "buckle": ((1, 0), ("gunmetal", 2)),
    "strap": ((2, 0), ("olive", 2)),
    "yoke": ((3, 0), ("olive", 3)),
    "sling": ((4, 0), ("dust", 6)),
}


#: The analytic shell of every piece, in the figure's own frame, for the clearance reading (`tools/sarim_gear_clearance.py`): a
#: list of dicts, appended by the builders below as they cut each piece. `CUR` names the man being built.
FRAMES = []
CUR = {"man": None, "piece": None}


def log(msg):
    print(f"[sarim_rifles_gear] {msg}", flush=True)


def palette_srgb(ramp, idx):
    with open(os.path.join(REPO, "data", "palette.json")) as fh:
        hexv = json.load(fh)["ramps"][ramp]["colors"][idx].lstrip("#")
    return np.array([int(hexv[i:i + 2], 16) for i in (0, 2, 4)], float)


# ---- a small GLB reader/writer -----------------------------------------------------------------------------------------
CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


class Glb:
    def __init__(self, raw):
        assert raw[:4] == b"glTF"
        off = 12
        while off < len(raw):
            ln, ty = struct.unpack_from("<II", raw, off)
            off += 8
            chunk = raw[off:off + ln]
            off += ln
            if ty == 0x4E4F534A:
                self.j = json.loads(chunk)
            elif ty == 0x004E4942:
                self.bin = bytearray(chunk)

    def acc(self, i):
        a = self.j["accessors"][i]
        bv = self.j["bufferViews"][a["bufferView"]]
        dt = CT[a["componentType"]]
        nc = NC[a["type"]]
        off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = bv.get("byteStride", 0)
        item = np.dtype(dt).itemsize * nc
        if stride and stride != item:
            raw = np.frombuffer(self.bin, np.uint8, a["count"] * stride, off).reshape(a["count"], stride)[:, :item]
            return np.frombuffer(raw.tobytes(), dt).reshape(a["count"], nc).copy()
        return np.frombuffer(self.bin, dt, a["count"] * nc, off).reshape(a["count"], nc).copy()

    def append(self, arr, ctype, typ, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        data = np.ascontiguousarray(arr.astype(CT[ctype])).tobytes()
        bv = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(data)}
        if target:
            bv["target"] = target
        self.bin += data
        self.j["bufferViews"].append(bv)
        acc = {"bufferView": len(self.j["bufferViews"]) - 1, "componentType": ctype, "count": len(arr), "type": typ}
        if typ in ("VEC3", "SCALAR") and ctype == 5126:
            acc["min"] = np.atleast_1d(arr.min(0)).astype(float).tolist()
            acc["max"] = np.atleast_1d(arr.max(0)).astype(float).tolist()
        self.j["accessors"].append(acc)
        return len(self.j["accessors"]) - 1

    def image_bytes(self, i=0):
        bv = self.j["bufferViews"][self.j["images"][i]["bufferView"]]
        o = bv.get("byteOffset", 0)
        return bytes(self.bin[o:o + bv["byteLength"]])

    def write(self, path):
        while len(self.bin) % 4:
            self.bin.append(0)
        self.j["buffers"][0]["byteLength"] = len(self.bin)
        js = json.dumps(self.j, separators=(",", ":")).encode()
        while len(js) % 4:
            js += b" "
        total = 12 + 8 + len(js) + 8 + len(self.bin)
        with open(path, "wb") as f:
            f.write(struct.pack("<III", 0x46546C67, 2, total))
            f.write(struct.pack("<II", len(js), 0x4E4F534A))
            f.write(js)
            f.write(struct.pack("<II", len(self.bin), 0x004E4942))
            f.write(bytes(self.bin))


# ---- the body, read from the pre-motion file --------------------------------------------------------------------------
class Body:
    """Per man: his trunk triangles in his own frame (f, l, u), the rifle's vertices, the joint indices he owns."""

    def __init__(self, g):
        self.g = g
        j = g.j
        self.joints = j["skins"][0]["joints"]
        self.jname = [j["nodes"][k]["name"] for k in self.joints]
        self.jindex = {n: i for i, n in enumerate(self.jname)}
        self.prims = {}
        for n in j["nodes"]:
            if "mesh" not in n:
                continue
            prim = j["meshes"][n["mesh"]]["primitives"][0]
            self.prims[n["name"]] = prim
        self.pos = {k: g.acc(p["attributes"]["POSITION"]).astype(float) for k, p in self.prims.items()}
        self.jt = {k: g.acc(p["attributes"]["JOINTS_0"])[:, 0].astype(int) for k, p in self.prims.items()}
        self.idx = {k: g.acc(p["indices"])[:, 0].astype(int).reshape(-1, 3) for k, p in self.prims.items()}
        self.uv = {k: g.acc(p["attributes"]["TEXCOORD_0"]).astype(float) for k, p in self.prims.items()}
        nodes = {n.get("name"): n for n in j["nodes"]}
        self.origin = {}
        for m in MEN:
            t = nodes[f"{m}_root"].get("translation", [0, 0, 0])
            # the rig node, its parent, is the identity; the root's own rotation is 180 deg about y and the slot is (x, z)
            self.origin[m] = np.array([t[0], 0.0, t[2]])
        self.bone_of_joint = [n.split("_", 1)[1] if n.split("_", 1)[0] in MEN else n for n in self.jname]
        self.man_of_joint = [n.split("_", 1)[0] for n in self.jname]

    def to_fig(self, m, p):
        """world -> figure frame (f, l, u)."""
        q = p - self.origin[m]
        return np.c_[q[:, 0], q[:, 2], q[:, 1]]

    def from_fig(self, m, F):
        return np.c_[F[:, 0], F[:, 2], F[:, 1]] + self.origin[m]

    def samples(self, m, bone):
        """The body's own points on one of the man's bones, in his frame: every vertex bound to it, and the centroids and edge
        midpoints of the triangles wholly on it (the same samples the clearance reading uses)."""
        P, J, T = self.pos["uniform"], self.jt["uniform"], self.idx["uniform"]
        jid = self.jindex[f"{m}_{bone}"]
        F = self.to_fig(m, P)
        own = np.flatnonzero(J == jid)
        Ts = T[(J[T[:, 0]] == jid) & (J[T[:, 1]] == jid) & (J[T[:, 2]] == jid)]
        return np.concatenate([F[own], F[Ts].mean(1), (F[Ts[:, 0]] + F[Ts[:, 1]]) / 2, (F[Ts[:, 1]] + F[Ts[:, 2]]) / 2, (F[Ts[:, 2]] + F[Ts[:, 0]]) / 2])

    def trunk(self, m, bones=("spine", "pelvis", "hip_L", "hip_R")):
        """(a, b, c, tri index, bone name) of the uniform triangles whose three vertices are on the man's `bones`, in his frame."""
        P, J, T = self.pos["uniform"], self.jt["uniform"], self.idx["uniform"]
        ok = np.array([self.man_of_joint[J[t[0]]] == m and all(self.bone_of_joint[J[v]] in bones and J[v] == J[t[0]] for v in t) for t in T])
        Ts = T[ok]
        F = self.to_fig(m, P)
        # the outward normal from the file's own (counter-clockwise) winding IN WORLD, then into the figure's axes: the figure
        # frame (f, l, u) is a mirror of the world's (x, y, z), so a cross product taken in it points inward
        nw = np.cross(P[Ts[:, 1]] - P[Ts[:, 0]], P[Ts[:, 2]] - P[Ts[:, 0]])
        nw /= np.maximum(np.linalg.norm(nw, axis=1, keepdims=True), 1e-12)
        nf = np.c_[nw[:, 0], nw[:, 2], nw[:, 1]]
        return F[Ts[:, 0]], F[Ts[:, 1]], F[Ts[:, 2]], np.flatnonzero(ok), np.array([self.bone_of_joint[J[t[0]]] for t in Ts]), nf


def cast(a, b, c, org, dr):
    """Moeller-Trumbore, M rays against T triangles -> (t [M] of the NEAREST hit or inf, normal [M, 3] facing the ray origin)."""
    e1, e2 = b - a, c - a
    M = len(org)
    t_best = np.full(M, np.inf)
    n_best = np.zeros((M, 3))
    nrm = np.cross(e1, e2)
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-12)
    for k in range(0, M, 512):
        o = org[k:k + 512, None, :]
        d = dr[k:k + 512, None, :]
        pv = np.cross(d, e2[None])
        det = (e1[None] * pv).sum(-1)
        ok = np.abs(det) > 1e-12
        inv = 1.0 / np.where(ok, det, 1.0)
        tv = o - a[None]
        u = (tv * pv).sum(-1) * inv
        qv = np.cross(tv, e1[None])
        v = (d * qv).sum(-1) * inv
        t = (e2[None] * qv).sum(-1) * inv
        hit = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-6)
        t = np.where(hit, t, np.inf)
        j = t.argmin(1)
        tm = t[np.arange(len(j)), j]
        t_best[k:k + 512] = tm
        n = nrm[j]
        flip = (n * d[:, 0, :]).sum(-1) > 0
        n[flip] *= -1
        n_best[k:k + 512] = n
    return t_best, n_best


# ---- mesh building ------------------------------------------------------------------------------------------------------
class Mesh:
    """Flat list of triangles with their own vertices (a gear face keeps its own normal), one texel block a face."""

    def __init__(self):
        self.P, self.N, self.block, self.J = [], [], [], []

    def quad(self, p0, p1, p2, p3, n, block, joint, smooth=None):
        """p0..p3 counter-clockwise seen from the side n points to."""
        nn = smooth if smooth is not None else [n] * 4
        base = len(self.P)
        for p, q in zip((p0, p1, p2, p3), nn):
            self.P.append(p)
            self.N.append(q)
            self.block.append(block)
            self.J.append(joint)
        return [(base, base + 1, base + 2), (base, base + 2, base + 3)]

    def arrays(self):
        P = np.array(self.P, float)
        N = np.array(self.N, float)
        N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        return P, N, np.array(self.block), np.array(self.J)


def lift_over(host_pts, pts, tg, sd, nz, width, standoff, margin=0.0015):
    """Per station the standoff that clears the host's own body samples under it: the highest of them over the station's footprint
    (its width and a spacing either way), plus `margin`, never under `standoff`; then a running max over the neighbours so the
    inner face does not kink. This is what makes a piece clear the body it is rigid with at bind, by construction."""
    n = len(pts)
    out = np.full(n, float(standoff))
    sp = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    sp = np.r_[sp, sp[-1]]
    for i in range(n):
        d = host_pts - pts[i]
        along, across, up = d @ tg[i], d @ sd[i], d @ nz[i]
        near = (np.abs(along) < sp[i] * 1.0 + 0.002) & (np.abs(across) < width / 2 + 0.002) & (up > -0.03) & (up < 0.05)
        if near.any():
            out[i] = max(out[i], float(up[near].max()) + margin)
    return np.maximum.reduce([np.r_[out[1:], out[-1]], out, np.r_[out[0], out[:-1]]])


def ribbon(mesh, tris, pts, nrm, width, thick, standoff, block, joint, close_ends=True, host_pts=None):
    """A strap along the centreline `pts` (n, 3) lying on a surface with outward normals `nrm`: inner face `standoff` over the
    surface (more where the host's own body stands higher: `lift_over`), outer face `thick` over that. Eight triangles a segment,
    a cap at each end."""
    n = len(pts)
    tg = np.gradient(pts, axis=0)
    tg /= np.maximum(np.linalg.norm(tg, axis=1, keepdims=True), 1e-12)
    sd = np.cross(nrm, tg)
    sd /= np.maximum(np.linalg.norm(sd, axis=1, keepdims=True), 1e-12)
    nz = np.cross(tg, sd)
    nz /= np.maximum(np.linalg.norm(nz, axis=1, keepdims=True), 1e-12)   # re-orthogonalised outward normal
    so = lift_over(host_pts, pts, tg, sd, nz, width, standoff) if host_pts is not None else np.full(n, float(standoff))
    hw = width / 2
    inn = pts + nz * so[:, None]
    out = pts + nz * (so + thick)[:, None]
    iL, iR = inn - sd * hw, inn + sd * hw
    oL, oR = out - sd * hw, out + sd * hw
    for i in range(n - 1):
        j = i + 1
        seg = (inn[j] + out[j]) / 2 - (inn[i] + out[i]) / 2
        ln = float(np.linalg.norm(seg))
        e_ = seg / max(ln, 1e-12)
        FRAMES.append({"man": CUR["man"], "piece": CUR["piece"], "joint": joint, "kind": "obb",
                       "c": ((inn[i] + out[i] + inn[j] + out[j]) / 4).tolist(),
                       "ax": [e_.tolist(), sd[i].tolist(), nz[i].tolist()], "h": [ln / 2, width / 2, thick / 2]})
        # outer face (normal nz), inner face (-nz), left edge (-sd), right edge (+sd); counter-clockwise from outside
        tris += mesh.quad(oL[i], oR[i], oR[j], oL[j], nz[i], block, joint, smooth=[nz[i], nz[i], nz[j], nz[j]])
        tris += mesh.quad(iR[i], iL[i], iL[j], iR[j], -nz[i], block, joint, smooth=[-nz[i], -nz[i], -nz[j], -nz[j]])
        tris += mesh.quad(iL[i], oL[i], oL[j], iL[j], -sd[i], block, joint)
        tris += mesh.quad(oR[i], iR[i], iR[j], oR[j], sd[i], block, joint)
    if close_ends:
        for k, sgn in ((0, -1), (n - 1, 1)):
            t_ = tg[k] * sgn
            if sgn < 0:
                tris += mesh.quad(iL[k], iR[k], oR[k], oL[k], t_, block, joint)
            else:
                tris += mesh.quad(iR[k], iL[k], oL[k], oR[k], t_, block, joint)


def box(mesh, tris, centre, ax, half, block, joint):
    """An oriented box: `ax` the three unit axes (rows), `half` the half sizes along them."""
    FRAMES.append({"man": CUR["man"], "piece": CUR["piece"], "joint": joint, "kind": "obb", "c": np.asarray(centre).tolist(),
                   "ax": np.asarray(ax).tolist(), "h": list(map(float, half))})
    for a_i in range(3):
        for sgn in (-1, 1):
            n = ax[a_i] * sgn
            o1, o2 = ax[(a_i + 1) % 3], ax[(a_i + 2) % 3]
            h1, h2 = half[(a_i + 1) % 3], half[(a_i + 2) % 3]
            c = centre + n * half[a_i]
            pts = [c - o1 * h1 - o2 * h2, c + o1 * h1 - o2 * h2, c + o1 * h1 + o2 * h2, c - o1 * h1 + o2 * h2]
            if np.dot(np.cross(pts[1] - pts[0], pts[2] - pts[1]), n) < 0:
                pts = pts[::-1]
            tris += mesh.quad(*pts, n, block, joint)


# ---- the three pieces ---------------------------------------------------------------------------------------------------
def build_belt(body, m, mesh, tris, joint):
    a, b, c, _, _, _ = body.trunk(m)
    V = np.concatenate([a, b, c])
    band = V[(V[:, 2] > BELT_Y[0] - 0.02) & (V[:, 2] < BELT_Y[1] + 0.02)]
    ctr = (band[:, :2].min(0) + band[:, :2].max(0)) / 2
    th = np.linspace(0, 2 * math.pi, BELT_COLUMNS, endpoint=False)
    ys = np.linspace(BELT_Y[0], BELT_Y[1], 4)
    org, dr = [], []
    for t_ in th:
        for y in ys:
            o = np.array([ctr[0] + 0.7 * math.cos(t_), ctr[1] + 0.7 * math.sin(t_), y])
            org.append(o)
            dr.append(-np.array([math.cos(t_), math.sin(t_), 0.0]))
    t_hit, _ = cast(a, b, c, np.array(org), np.array(dr))
    rad = (0.7 - t_hit).reshape(len(th), len(ys))
    rad[~np.isfinite(rad)] = np.nan
    r_col = np.nanmax(rad, axis=1)
    bad = ~np.isfinite(r_col)
    if bad.any():
        r_col[bad] = np.interp(np.flatnonzero(bad), np.flatnonzero(~bad), r_col[~bad], period=len(th))
    r_col = np.maximum.reduce([np.roll(r_col, -1), r_col, np.roll(r_col, 1)])      # cell max over a neighbourhood
    ri = r_col + BELT_STANDOFF
    ro = ri + BELT_THICK
    y0, y1 = BELT_Y

    def P(col, r, y):
        t_ = th[col % len(th)]
        rr = r[col % len(th)]
        return np.array([ctr[0] + rr * math.cos(t_), ctr[1] + rr * math.sin(t_), y])

    def radial(col):
        t_ = th[col % len(th)]
        return np.array([math.cos(t_), math.sin(t_), 0.0])

    for i in range(len(th)):
        j = i + 1
        up, dn = np.array([0, 0, 1.0]), np.array([0, 0, -1.0])
        tris += mesh.quad(P(i, ro, y0), P(j, ro, y0), P(j, ro, y1), P(i, ro, y1), radial(i), "belt", joint, smooth=[radial(i), radial(j), radial(j), radial(i)])
        tris += mesh.quad(P(j, ri, y0), P(i, ri, y0), P(i, ri, y1), P(j, ri, y1), -radial(i), "belt", joint, smooth=[-radial(j), -radial(i), -radial(i), -radial(j)])
        tris += mesh.quad(P(i, ri, y1), P(i, ro, y1), P(j, ro, y1), P(j, ri, y1), up, "belt", joint)
        tris += mesh.quad(P(i, ro, y0), P(i, ri, y0), P(j, ri, y0), P(j, ro, y0), dn, "belt", joint)
    # the buckle plate on the front (+f is column 0): standing on the belt's outer face
    r0 = ro[0]
    centre = np.array([ctr[0] + r0 + BUCKLE[2] / 2, ctr[1], (y0 + y1) / 2])
    CUR["piece"] = "buckle"
    box(mesh, tris, centre, np.array([[1.0, 0, 0], [0, 1.0, 0], [0, 0, 1.0]]), (BUCKLE[2] / 2, BUCKLE[0] / 2, BUCKLE[1] / 2), "buckle", joint)
    FRAMES.append({"man": CUR["man"], "piece": "belt", "joint": joint, "kind": "ring", "ctr": ctr.tolist(), "ri": ri.tolist(), "ro": ro.tolist(), "y": list(BELT_Y)})
    return dict(ctr=ctr, ri=ri, ro=ro, y=BELT_Y)


def build_harness(body, m, mesh, tris, joint):
    a, b, c, _, _, _ = body.trunk(m, bones=("spine",))
    host = body.samples(m, "spine")
    out = {}
    for side, sgn in (("L", 1.0), ("R", -1.0)):
        lat = sgn * STRAP_L
        org, dr, kind = [], [], []
        # the front, rising from the chest rig's top corner (u 1.25) to the shoulder line
        for u in np.arange(1.24, 1.381, 0.02):
            org.append([1.0, lat, u]); dr.append([-1.0, 0, 0]); kind.append("front")
        # over the shoulder, front to back, cast down
        for f in np.arange(0.06, -0.20, -0.02):
            org.append([f, lat, 1.80]); dr.append([0, 0, -1.0]); kind.append("top")
        # down the back to the yoke
        for u in np.arange(1.36, 1.119, -0.02):
            org.append([-1.0, lat * 0.6, u]); dr.append([1.0, 0, 0]); kind.append("back")
        org, dr = np.array(org), np.array(dr)
        t_hit, nrm = cast(a, b, c, org, dr)
        pts = org + dr * t_hit[:, None]
        okm = np.isfinite(t_hit)
        kind = np.array(kind)
        # the top run only counts where it lands on the shoulder, not on the neck or past it
        keep = okm & ~((kind == "top") & ((pts[:, 2] < 1.30) | (np.abs(pts[:, 1]) < 0.02)))
        pts, nrm, kind = pts[keep], nrm[keep], kind[keep]
        if len(pts) < 8:
            raise SystemExit(f"{m} strap {side}: only {len(pts)} surface points")
        # smooth the run, keep it on the surface side
        ker = np.array([0.25, 0.5, 0.25])
        ps = pts.copy()
        for d in range(3):
            ps[1:-1, d] = ker[0] * pts[:-2, d] + ker[1] * pts[1:-1, d] + ker[2] * pts[2:, d]
        nrm = nrm / np.linalg.norm(nrm, axis=1, keepdims=True)
        CUR["piece"] = f"strap_{side}"
        ribbon(mesh, tris, ps, nrm, STRAP_W, STRAP_T, STRAP_STANDOFF, "strap", joint, host_pts=host)
        out[side] = (ps, nrm)
    # the yoke plate where the two straps meet, centred on the back
    la, lb = out["L"][0][-1], out["R"][0][-1]
    centre = (la + lb) / 2
    t_hit, nrm = cast(a, b, c, np.array([[-1.0, centre[1], centre[2]]]), np.array([[1.0, 0, 0]]))
    if np.isfinite(t_hit[0]):
        p0 = np.array([-1.0 + t_hit[0], centre[1], centre[2]])
        n0 = nrm[0]
        ax = np.array([n0, [0, 1.0, 0], np.cross(n0, [0, 1.0, 0])])
        ax[2] /= np.linalg.norm(ax[2])
        ax[1] = np.cross(ax[2], ax[0])
        CUR["piece"] = "yoke"
        d_ = host - p0
        foot = (np.abs(d_ @ ax[1]) < 0.030 + 0.002) & (np.abs(d_ @ ax[2]) < 0.030 + 0.002) & (d_ @ n0 > -0.03) & (d_ @ n0 < 0.05)
        lift = max(STRAP_STANDOFF, float((d_ @ n0)[foot].max()) + 0.0015 if foot.any() else 0.0)
        box(mesh, tris, p0 + n0 * (lift + 0.004), ax, (0.004, 0.030, 0.030), "yoke", joint)
    return out


def build_sling(body, m, mesh, tris, joint):
    W = body.pos["weapon"][np.array([body.man_of_joint[k] == m for k in body.jt["weapon"]])]
    F = body.to_fig(m, W)
    cen = F.mean(0)
    u = np.linalg.svd(F - cen, full_matrices=False)[2][0]
    if u[0] < 0:
        u = -u
    proj = (F - cen) @ u
    butt = cen + u * proj.min()
    up = np.array([0, 0, 1.0]) - u * u[2]
    up /= np.linalg.norm(up)
    side = np.cross(up, u)

    def under(x):
        st = F[np.abs(proj - (proj.min() + x)) < 0.03]
        return float(((st - cen) @ up).min()) if len(st) else float(((F - cen) @ up).min())

    N = 12
    pts, nrm = [], []
    for i in range(N + 1):
        x = SLING_REAR + (SLING_FRONT - SLING_REAR) * i / N
        t_ = i / N
        drop = 0.012 + SLING_SAG * math.sin(math.pi * t_)
        pts.append(butt + u * x + up * (under(x) - drop - (butt - cen) @ up))
        nrm.append(up)
    pts = np.array(pts)
    # the ribbon lies flat across the sag: its face normal is `side`'s cross with the path's tangent, outward = up
    nr = np.array(nrm)
    # ribbon() widens along cross(nrm, tangent); with nrm = up that is the rifle's own side axis
    ribbon(mesh, tris, pts - nr * SLING_T, nr, SLING_W, SLING_T, 0.0, "sling", joint)
    return dict(length=float(np.ptp(proj)))


# ---- the atlas ------------------------------------------------------------------------------------------------------------
def block_uv(name):
    (cx, cy), _ = GEAR_TEXELS[name]
    px = (cx + 0.5) * BLOCK_PX
    py = ATLAS // 2 + (cy + 0.5) * BLOCK_PX
    return np.array([px / ATLAS, py / ATLAS])       # glTF: v from the TOP of the image


def hash01(ix, iy, seed):
    """A hand-rolled integer hash in [0, 1): a deterministic weave, never mathutils.noise."""
    h = (ix.astype(np.uint64) * np.uint64(374761393) + iy.astype(np.uint64) * np.uint64(668265263) + np.uint64(seed) * np.uint64(2246822519)) & np.uint64(0xFFFFFFFF)
    h = ((h ^ (h >> np.uint64(13))) * np.uint64(1274126177)) & np.uint64(0xFFFFFFFF)
    h = h ^ (h >> np.uint64(16))
    return (h & np.uint64(0xFFFFFF)).astype(float) / float(0x1000000)


def compose_atlas(src_jpeg):
    im = Image.open(io.BytesIO(src_jpeg)).convert("RGB")
    assert im.size == (2048, 1024), im.size
    atlas = np.zeros((ATLAS, ATLAS, 3), np.uint8)
    atlas[:1024] = np.asarray(im)
    return atlas


def put_blocks(atlas):
    for name, ((cx, cy), (ramp, idx)) in GEAR_TEXELS.items():
        x0, y0 = cx * BLOCK_PX, ATLAS // 2 + cy * BLOCK_PX
        atlas[y0:y0 + BLOCK_PX, x0:x0 + BLOCK_PX] = palette_srgb(ramp, idx).round().astype(np.uint8)
    return atlas


def tri_texels(uv, W, H, grow=0.75):
    """Every texel centre inside the uv triangle, or within `grow` px of its edges (pixel coordinates, y down): (xs, ys,
    barycentric [n, 3]). The grown edge is what stops a seam of unpainted texels along a triangle's border, where the texel's
    centre is a hair outside every one of the two triangles that share it."""
    p = uv * np.array([W, H])
    x0, y0 = np.floor(p.min(0) - grow).astype(int)
    x1, y1 = np.ceil(p.max(0) + grow).astype(int)
    x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, W), min(y1, H)
    if x1 <= x0 or y1 <= y0:
        return None
    xs, ys = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
    q = np.c_[xs.ravel() + 0.5, ys.ravel() + 0.5]
    a, b, c = p
    d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(d) < 1e-12:
        return None
    l1 = ((b[1] - c[1]) * (q[:, 0] - c[0]) + (c[0] - b[0]) * (q[:, 1] - c[1])) / d
    l2 = ((c[1] - a[1]) * (q[:, 0] - c[0]) + (a[0] - c[0]) * (q[:, 1] - c[1])) / d
    l3 = 1 - l1 - l2
    # distance of the centre to each edge, in px, positive inside: barycentric x the triangle's height on that edge
    ok = np.ones(len(q), bool)
    for lam, (u_, v_) in ((l1, (b, c)), (l2, (c, a)), (l3, (a, b))):
        edge = np.hypot(*(v_ - u_))
        height = abs(d) / max(edge, 1e-9)
        ok &= lam * height >= -grow
    if not ok.any():
        return None
    return xs.ravel()[ok], ys.ravel()[ok], np.c_[l1[ok], l2[ok], l3[ok]]


def arc_table(body, m):
    """s(l): arc length across the chest's front from his centre line, as a function of the lateral offset, from the front-facing
    triangles of the spine in the chest band (a bin's mean |n_f| / |n_h|), so a pocket 62 mm wide on the body is 62 mm."""
    a, b, c, _, bones, nrm = body.trunk(m, bones=("spine",))
    cen = (a + b + c) / 3
    sel = (cen[:, 2] > 1.05) & (cen[:, 2] < 1.30) & (nrm[:, 0] > 0.25)
    hz = np.hypot(nrm[:, 0], nrm[:, 1])
    ratio = np.abs(nrm[:, 0]) / np.maximum(hz, 1e-9)
    bins = np.arange(-0.30, 0.3001, 0.01)
    mid = (bins[:-1] + bins[1:]) / 2
    k = np.full(len(mid), np.nan)
    for i in range(len(mid)):
        q = sel & (cen[:, 1] >= bins[i]) & (cen[:, 1] < bins[i + 1])
        if q.sum() >= 2:
            k[i] = np.clip(ratio[q].mean(), 0.35, 1.0)
    k = np.where(np.isfinite(k), k, np.nanmean(k))
    ds = 0.01 / k                                   # the arc a 10 mm lateral bin spans
    s = np.concatenate([[0], np.cumsum(ds)])
    sl = (bins[:-1] + bins[1:]) / 2
    s_mid = (s[:-1] + s[1:]) / 2
    s0 = np.interp(0.0, sl, s_mid)
    return sl, s_mid - s0


def paint_body(atlas, body, m, stats):
    """The chest rig and the two hip pouches, painted onto the man's trunk texels (he and his two fellows share the uv set)."""
    a, b, c, tri_ix, bones, nrm = body.trunk(m, bones=("spine", "pelvis", "hip_L", "hip_R"))
    UV = body.uv["uniform"]
    T = body.idx["uniform"]
    sl, sv = arc_table(body, m)
    H, W = 1024, 2048
    painted = np.zeros((H, W), bool)
    # centre line of the chest in l: where the spine's chest band is centred
    cb = np.concatenate([a, b, c])
    cb = cb[(cb[:, 2] > 1.05) & (cb[:, 2] < 1.30)]
    l_mid = (cb[:, 1].min() + cb[:, 1].max()) / 2
    stats["l_mid"] = float(l_mid)
    img = atlas[:H].astype(float)
    base = img.copy()
    for k in range(len(tri_ix)):
        if nrm[k, 0] < 0.15:                              # faces away from the front
            continue
        uvs = UV[T[tri_ix[k]]]
        tx = tri_texels(uvs, W, H)
        if tx is None:
            continue
        xs, ys, bc = tx
        P = bc[:, 0:1] * a[k] + bc[:, 1:2] * b[k] + bc[:, 2:3] * c[k]
        s = np.interp(P[:, 1] - l_mid, sl, sv)
        u = P[:, 2]
        col = paint_texel(s, u, P, nrm[k], xs, ys)
        if col is None:
            continue
        mask, rgb = col
        img[ys[mask], xs[mask]] = rgb
        painted[ys[mask], xs[mask]] = True
    atlas[:H] = np.clip(img, 0, 255).round().astype(np.uint8)
    stats["painted_texels"] = int(painted.sum())
    return painted


def blend(c0, c1, k):
    return c0 * (1 - k)[:, None] + c1 * k[:, None]


def paint_texel(s, u, P, n, xs, ys):
    """Colour for the texels at arc position s (m) and height u (m), or None. Webbing-olive pockets, darker flaps, stitching."""
    olive_mid = palette_srgb("olive", 2)
    olive_dark = palette_srgb("olive", 3)
    olive_light = palette_srgb("olive", 1)
    pw, gap = RIG_POCKET_W, RIG_GAP
    span = RIG_POCKETS * pw + (RIG_POCKETS - 1) * gap
    panel_w = span / 2 + RIG_PANEL_PAD
    out = np.zeros((len(s), 3))
    mask = np.zeros(len(s), bool)
    # ---- the chest rig
    in_panel = (np.abs(s) < panel_w) & (u > RIG_U[0] - 0.012) & (u < RIG_FLAP_U[1] + 0.006)
    if in_panel.any():
        x = s + span / 2                                       # from the rig's left edge
        cell = np.floor(x / (pw + gap)).astype(int)
        xin = x - cell * (pw + gap)                            # inside the cell's column
        on_pocket = (cell >= 0) & (cell < RIG_POCKETS) & (xin < pw)
        weave = 0.94 + 0.06 * hash01((s * 700).astype(int), (u * 700).astype(int), 11)
        base_col = np.where(on_pocket[:, None], olive_mid * 1.18, olive_dark * 0.75)
        # a magazine's bulge: lighter in the pocket's middle, darker to its edges and its bottom
        edge = np.minimum(xin, pw - xin) / (pw / 2)
        bulge = 0.80 + 0.28 * np.clip(edge, 0, 1) ** 0.6
        base_col = base_col * np.where(on_pocket, bulge, 1.0)[:, None] * weave[:, None]
        # the flap: the upper 95 mm, darker, its lower edge shadowed
        in_flap = on_pocket & (u > RIG_FLAP_U[0]) & (u < RIG_FLAP_U[1])
        base_col = np.where(in_flap[:, None], base_col * 0.72, base_col)
        under = on_pocket & (u > RIG_FLAP_U[0] - 0.012) & (u <= RIG_FLAP_U[0])
        base_col = np.where(under[:, None], base_col * 0.55, base_col)
        # stitching: a 1.5 mm line 4 mm in from the pocket's edges and the flap's, dashed, lighter
        dash = (np.floor(u / 0.005).astype(int) % 2 == 0)
        st_v = on_pocket & ((np.abs(xin - 0.004) < 0.0011) | (np.abs(xin - (pw - 0.004)) < 0.0011)) & (u > RIG_U[0] + 0.004) & (u < RIG_FLAP_U[0] - 0.006) & dash
        dash_h = (np.floor(s / 0.005).astype(int) % 2 == 0)
        st_f = in_flap & (np.abs(u - (RIG_FLAP_U[0] + 0.005)) < 0.0011) & dash_h
        base_col = np.where((st_v | st_f)[:, None], olive_light * 0.95, base_col)
        # the toggle: a 9 mm dark disc at the flap's middle
        cx = (xin - pw / 2)
        cu = u - (RIG_FLAP_U[0] + 0.030)
        tog = in_flap & (cx * cx + cu * cu < 0.0045 ** 2)
        base_col = np.where(tog[:, None], np.array([38.0, 34.0, 28.0]), base_col)
        # a wear of the canvas: faint sun-faded patches
        fade = 1.0 + 0.10 * (hash01((s * 120).astype(int), (u * 120).astype(int), 3) - 0.5)
        base_col = base_col * fade[:, None]
        out = np.where(in_panel[:, None], base_col, out)
        mask |= in_panel
    # ---- the hip pouches, a hand's width either side of the buckle: arc +-HIP_POUCH_S, under the belt
    for sgn in (-1, 1):
        sp = sgn * s
        in_p = (sp > HIP_POUCH_S[0]) & (sp < HIP_POUCH_S[1]) & (u > HIP_POUCH_U[0]) & (u < HIP_POUCH_U[1])
        if not in_p.any():
            continue
        xin = sp - HIP_POUCH_S[0]
        edge = np.minimum(xin, HIP_POUCH_W - xin) / (HIP_POUCH_W / 2)
        col = olive_mid[None, :] * 1.18 * (0.82 + 0.22 * np.clip(edge, 0, 1) ** 0.6)[:, None]
        flap = u > HIP_POUCH_U[1] - 0.040
        col = np.where(flap[:, None], col * 0.78, col)
        low = (u > HIP_POUCH_U[1] - 0.040 - 0.010) & (u <= HIP_POUCH_U[1] - 0.040)
        col = np.where(low[:, None], col * 0.55, col)
        dashu = (np.floor(u / 0.005).astype(int) % 2 == 0)
        stv = ((np.abs(xin - 0.004) < 0.0011) | (np.abs(xin - (HIP_POUCH_W - 0.004)) < 0.0011)) & (u < HIP_POUCH_U[1] - 0.046) & dashu
        col = np.where(stv[:, None], olive_light * 0.95, col)
        col = col * (0.94 + 0.06 * hash01((sp * 700).astype(int), (u * 700).astype(int), 5))[:, None]
        out = np.where(in_p[:, None], col, out)
        mask |= in_p
    if not mask.any():
        return None
    return mask, out[mask]


# ---- the graft --------------------------------------------------------------------------------------------------------------
def build_gear(g):
    """The gear of all three men, in each man's own frame: (body, mesh, tris, info). `FRAMES` is filled as a side effect."""
    body = Body(g)
    mesh = Mesh()
    tris = []
    info = {}
    FRAMES.clear()
    # the joint the rifle is bound to in the pre-motion file, per man
    wj = {}
    for m in MEN:
        ks = np.unique(body.jt["weapon"][[body.man_of_joint[k] == m for k in body.jt["weapon"]]])
        assert len(ks) == 1, ks
        wj[m] = int(ks[0])
    for m in MEN:
        CUR["man"] = m
        CUR["piece"] = "belt"
        belt = build_belt(body, m, mesh, tris, body.jindex[f"{m}_pelvis"])
        CUR["piece"] = "harness"
        harness = build_harness(body, m, mesh, tris, body.jindex[f"{m}_spine"])
        CUR["piece"] = "sling"
        info[m] = {"belt": belt, "harness": harness, "sling": build_sling(body, m, mesh, tris, wj[m])}
    return body, mesh, tris, info


def pre_motion_glb():
    return Glb(subprocess.check_output(["git", "-C", REPO, "show", f"{BASE_REV}:art/meshes/sarim_rifles.glb"]))


def main():
    g = pre_motion_glb()
    j = g.j
    body, mesh, tris, info = build_gear(g)
    # to world: the meshes were built in each man's own frame
    mans = []
    P, N, block, J = mesh.arrays()
    owner = np.array([body.man_of_joint[k] for k in J])
    Pw = P.copy()
    Nw = N.copy()
    for m in MEN:
        sel = owner == m
        Pw[sel] = body.from_fig(m, P[sel])
        Nw[sel] = np.c_[N[sel][:, 0], N[sel][:, 2], N[sel][:, 1]]
    # NB: build_belt and build_harness work in the figure frame (f, l, u); the sling's points were taken in it too.
    UVg = np.array([block_uv(b_) for b_ in block])
    # the quads were wound counter-clockwise in the figure's mirrored frame: set every face to agree with its own normal in world
    tri_a = np.array(tris, np.uint32)
    gn = np.cross(Pw[tri_a[:, 1]] - Pw[tri_a[:, 0]], Pw[tri_a[:, 2]] - Pw[tri_a[:, 0]])
    vn = Nw[tri_a].sum(1)
    flip = (gn * vn).sum(1) < 0
    tri_a[flip] = tri_a[flip][:, [0, 2, 1]]
    log(f"faces re-wound for world handedness: {int(flip.sum())} of {len(tri_a)}")
    idx = tri_a.reshape(-1)
    tri_count = len(tris)
    log(f"gear: {len(P)} vertices, {tri_count} triangles ({tri_count // 3} a man)")

    # the atlas
    atlas = compose_atlas(g.image_bytes(0))
    stats = {}
    paint_body(atlas, body, "sar0", stats)
    log(f"painted {stats['painted_texels']} texels (chest rig and hip pouches), centre line at l = {stats['l_mid']:.3f} m")
    put_blocks(atlas)
    buf = io.BytesIO()
    Image.fromarray(atlas).save(buf, "JPEG", quality=JPEG_QUALITY, subsampling=0, optimize=True)
    jpeg = buf.getvalue()
    log(f"atlas {ATLAS} x {ATLAS} JPEG {len(jpeg)} bytes")

    # rescale every body primitive's v into the top half
    for name, prim in body.prims.items():
        uv = body.uv[name].copy()
        uv[:, 1] *= 0.5
        prim["attributes"]["TEXCOORD_0"] = g.append(uv, 5126, "VEC2", 34962)
    # the new image replaces the old one's bytes (the old view stays unreferenced; gltf-transform drops it)
    while len(g.bin) % 4:
        g.bin.append(0)
    g.j["bufferViews"].append({"buffer": 0, "byteOffset": len(g.bin), "byteLength": len(jpeg)})
    g.bin += jpeg
    j["images"][0]["bufferView"] = len(j["bufferViews"]) - 1

    # the `webbing` mesh, on the one skin and the one material
    joints = np.zeros((len(P), 4), np.uint8)
    joints[:, 0] = J
    weights = np.zeros((len(P), 4), np.float32)
    weights[:, 0] = 1.0
    prim = {
        "attributes": {
            "POSITION": g.append(Pw, 5126, "VEC3", 34962),
            "NORMAL": g.append(Nw, 5126, "VEC3", 34962),
            "TEXCOORD_0": g.append(UVg, 5126, "VEC2", 34962),
            "JOINTS_0": g.append(joints, 5121, "VEC4", 34962),
            "WEIGHTS_0": g.append(weights, 5126, "VEC4", 34962),
        },
        "indices": g.append(idx.astype(np.uint32), 5125, "SCALAR", 34963),
        "mode": 4,
        "material": 0,
    }
    j["meshes"].append({"name": "webbing", "primitives": [prim]})
    j["nodes"].append({"name": "webbing", "mesh": len(j["meshes"]) - 1, "skin": 0, "extras": {"rl_role": "webbing"}})
    new_node = len(j["nodes"]) - 1
    rig = next(n for n in j["nodes"] if n.get("name") == "rig")
    # keep the role meshes in the order the file lists them: boot, face, keffiyeh, uniform, webbing, weapon
    pos = rig["children"].index(next(i for i, n in enumerate(j["nodes"]) if n.get("name") == "weapon"))
    rig["children"].insert(pos, new_node)
    g.write(OUT)
    log(f"wrote {OUT} ({os.path.getsize(OUT)} bytes)")
    return info


if __name__ == "__main__":
    main()
