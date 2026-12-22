"""militia_cell's base gear on today's rigid body (GH-2799, Route B, the lead's ruling of 21 Dec 2026; the method of GH-2690's
`sarim_rifles_gear.py`): ONE rigid mesh, a rifle `sling` (role `webbing`) on the team's baked material, and everything else PAINTED: the
Meshy plate carrier RECOLOURED, its whole footprint (the belt and cummerbund at its foot, the side pouches, the shoulder pads and their
slots, the back panel), into one faded dust-brown chest-rig garment (`ramps.dust[5]`), with four magazine pockets and two 38 mm
shoulder harness straps (front and back) painted on it. No pouch pair or cross-strap: the code paints exactly those four pockets and two straps.

What the reviews measured, and so what is NOT here. A belt on the pelvis floated 36 mm off the spine-bound shirt hem at rest (55 in
idle, 74 pinned) with the shirt through it, and the bake already carries its own belt: it is recoloured, not duplicated. A yoke plate
on the spine floated 38 mm over the back panel or sank 26 mm into it, because the importer bound that panel and the shoulder pads to
the UPPER-ARM bones; a geometry strap over the shoulder floated 17.8 mm (bar 15) over the torn neck drape, and trimmed to the bar
shrank to patches. So no belt, yoke or strap geometry; the straps are paint, which cannot float.

    python3 tools/units/militia_cell_gear.py            # writes art/meshes/militia_cell.glb (pre-motion, gear grafted)
    pnpm motion:meshes -- --id=militia_cell --base=13f667ff+militia-gear   # reads that file; the pass refuses a second run
    pnpm gait:meshes -- --id=militia_cell
    pnpm encode:meshes

Needs python3 with numpy and Pillow (as `tools/test_black_texels.py` does); no Blender.

Why a graft on bytes. The Meshy source `art/meshy/militia-cell-*-01a0f30b/model.glb` is not in the tree (the importer
`import_meshy_crew_team.py` cannot run), but the importer's own output is: `rl_motion.base` is `13f667ff`, the file BEFORE the
motion pass, and the motion and gait passes reproduce every shipped clip from it to 0.000 mm (measured, GH-2690 sheet, section 1).
So this module starts from `git show 13f667ff:art/meshes/militia_cell.glb`, always, and a re-run is a re-run of the whole chain.

Frame. The two men are one clone (identical local vertices, one shared UV set: the two men's uniform islands overlap texel for
texel, measured), each standing on his own slot. A figure's frame is the world frame less his root's (x, z): f = +x forward,
l = +z (his LEFT is +z, his right -z), u = +y.

Real sizes (the plan, section 12; no part is enlarged):
  sling       28 mm canvas, 3 mm thick, 50 mm of sag, rear swivel 0.05 m and forend swivel 0.58 m from the butt
  chest rig   painted: four 62 mm AK magazine pockets with 6 mm webbing between, a 300 x 180 mm panel, flaps 85 mm tall
  harness     painted: 38 mm straps from the rig's top corners over each shoulder and down the back

Binding: the sling is rigid on the joint the rifle is bound to in the pre-motion file (`forearm_R`); the motion pass moves it to the
weapon bone with the rifle (`MotionTeam.sling`, which `apply-hold.ts` checks). `webbing` is what makes GH-2658's `BACK_GEAR` judge it.

Colour: the body's own 2048 x 1024 atlas, UVs untouched. The sling's one flat colour is a 16 px block in the atlas's black gutter
(texels no island of any mesh touches, with an 8 px margin), found here and pinned per face, as `yahalom_gear.py` and
`mortar_team_gear.py` pin theirs. The carrier is recoloured by projection: every texel of a carrier triangle takes the dust ramp (`CARRIER_KEY`) at
its own luminance, so the MOLLE rows and the slots stay (the upper-arm-bound panel and pads, and the neck column, only where the
texel itself reads as carrier); then the pockets and straps are painted. No `mathutils.noise`; the weave is a hand-rolled hash.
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
OUT = os.path.join(REPO, "art", "meshes", "militia_cell.glb")
MEN = ("mil0", "mil1")
ATLAS_W, ATLAS_H = 2048, 1024
JPEG_QUALITY = 90

# ---- real sizes, metres ----------------------------------------------------------------------------------------------
STRAP_W = 0.038
STRAP_L = 0.115                  # lateral offset of each strap from the spine's line, at the chest
SLING_W = 0.028
SLING_T = 0.003
SLING_SAG = 0.050
SLING_REAR = 0.05                # metres from the butt
SLING_FRONT = 0.58

#: The carrier's band of heights (u, metres): its belt and cummerbund at the foot, the side pouches, the front, the shoulder pads,
#: the back panel (`carrier_triangles` says which triangles).
CARRIER_U = (0.95, 1.42)
#: Where only the TEXEL can say (the upper-arm-bound panel and pads, the neck column) it is carrier when saturated warm tan
#: (saturation over CARRIER_SAT[0], full weight at CARRIER_SAT[1]) or near black (luminance under CARRIER_DARK[1], full under [0]).
CARRIER_NECK_U = 1.27           # above this, within CARRIER_NECK_L of his centre line, is the keffiyeh's drape, not the carrier
CARRIER_NECK_L = 0.13
CARRIER_YOKE_UP = 0.30          # a neck-column triangle whose normal points up by more than this is the carrier's collar yoke
CARRIER_ARM_L = 0.34            # a shoulder pad is within this of his centre line
CARRIER_PANEL_L = 0.16          # the back panel the importer bound to the upper arm: within this of his centre line, up to CARRIER_PANEL_U
CARRIER_PANEL_U = 1.32
CARRIER_PAD_U = 1.25            # the shoulder pads: this high or higher
JOINT_BALL_TRIS = 72            # a welded component of exactly this many uniform triangles is a joint ball (an icosphere), not cloth
CARRIER_HEM_U = 1.06            # below this a spine triangle is the shirt hem as much as the carrier: recoloured only where its texel reads as carrier
CARRIER_SAT = (0.36, 0.48)
CARRIER_NECK_SAT = (0.55, 0.65)
CARRIER_CORPSE_DARK = (70.0, 135.0)  # and the carrier's grey magazine panel (luminance ~90 to 125) is carrier there too
CARRIER_CORPSE_SAT = (0.24, 0.34)   # core texels the dead man's triangles also sample: a looser test than CARRIER_SAT (measured: 61% of the
                                  # other core texels pass the strict one; the shared ones' mean is paler tan, saturation 0.30)
CARRIER_DARK = (40.0, 85.0)

# chest rig, painted (arc length s across the front from his centre line, u height)
RIG_POCKET_W = 0.062
RIG_GAP = 0.006
RIG_POCKETS = 4
RIG_U = (1.10, 1.25)             # the four pockets' body, 150 mm
RIG_FLAP_U = (1.17, 1.265)       # the flap, 95 mm, standing 15 mm over the pocket's top
RIG_PANEL_PAD = 0.017

# atlas gear blocks: name -> palette (ramp, index); the block's place is found in the gutter (`find_gutter`)
BLOCK_PX = 16
CARRIER_KEY = ("dust", 5)          # data/palette.json ramps.dust.colors[5] #806032, a faded dust-brown (index 0 is the lightest)
GEAR_TEXELS = {
        "sling": ("dust", 5),          # the carrier's own faded dust-brown, so the sling and the carrier are one cloth
}
GEAR_GAIN = 1.0                  # the carrier recolour's own gain on dust.5; the sling is the same, so the two are one colour
SPILL_CEILING = 8200               # measured 7,945 on the shipped build (the grown edge of a painted triangle): a spill past this fails the build
GUTTER_MARGIN = 8                # px kept clear of every island around a block (one JPEG block, and the mip chain's reach)
BLOCK_AT = {}                    # name -> (x, y) of the block's top-left texel, filled by `find_gutter`


def log(msg):
    print(f"[militia_cell_gear] {msg}", flush=True)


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


def ribbon(mesh, tris, pts, nrm, width, thick, standoff, block, joint, close_ends=True):
    """A strap along the centreline `pts` (n, 3) lying on a surface with outward normals `nrm`: inner face `standoff` over the
    surface, outer face `thick` over that. Eight triangles a segment, a cap at each end."""
    n = len(pts)
    tg = np.gradient(pts, axis=0)
    tg /= np.maximum(np.linalg.norm(tg, axis=1, keepdims=True), 1e-12)
    sd = np.cross(nrm, tg)
    sd /= np.maximum(np.linalg.norm(sd, axis=1, keepdims=True), 1e-12)
    nz = np.cross(tg, sd)
    nz /= np.maximum(np.linalg.norm(nz, axis=1, keepdims=True), 1e-12)   # re-orthogonalised outward normal
    so = np.full(n, float(standoff))
    hw = width / 2
    inn = pts + nz * so[:, None]
    out = pts + nz * (so + thick)[:, None]
    iL, iR = inn - sd * hw, inn + sd * hw
    oL, oR = out - sd * hw, out + sd * hw
    for i in range(n - 1):
        j = i + 1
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


# ---- the sling ---------------------------------------------------------------------------------------------------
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
    """The uv (glTF: v from the TOP of the image) of the centre of a gear block, in the gutter."""
    x, y = BLOCK_AT[name]
    return np.array([(x + BLOCK_PX / 2) / ATLAS_W, (y + BLOCK_PX / 2) / ATLAS_H])


def hash01(ix, iy, seed):
    """A hand-rolled integer hash in [0, 1): a deterministic weave, never mathutils.noise."""
    h = (ix.astype(np.uint64) * np.uint64(374761393) + iy.astype(np.uint64) * np.uint64(668265263) + np.uint64(seed) * np.uint64(2246822519)) & np.uint64(0xFFFFFFFF)
    h = ((h ^ (h >> np.uint64(13))) * np.uint64(1274126177)) & np.uint64(0xFFFFFFFF)
    h = h ^ (h >> np.uint64(16))
    return (h & np.uint64(0xFFFFFF)).astype(float) / float(0x1000000)


def compose_atlas(src_jpeg):
    im = Image.open(io.BytesIO(src_jpeg)).convert("RGB")
    assert im.size == (ATLAS_W, ATLAS_H), im.size
    return np.asarray(im).copy()


def island_mask(body):
    """Every texel any triangle of any body mesh touches (grown 0.75 px, as `tri_texels` does), on the one atlas."""
    cov = np.zeros((ATLAS_H, ATLAS_W), bool)
    for name in body.prims:
        UV, T = body.uv[name], body.idx[name]
        for t in T:
            tx = tri_texels(UV[t], ATLAS_W, ATLAS_H)
            if tx is not None:
                cov[tx[1], tx[0]] = True
    return cov


def find_gutter(body):
    """Place each gear block on the BLOCK_PX grid in texels no island touches, with GUTTER_MARGIN px clear all round: the first
    cells in row-major order, every other cell so two blocks never touch. Deterministic; raises if the atlas has no room."""
    cov = island_mask(body)
    near = cov.copy()
    r = GUTTER_MARGIN
    padded = np.pad(cov, r)
    near = np.zeros_like(cov)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            near |= padded[r + dy:r + dy + ATLAS_H, r + dx:r + dx + ATLAS_W]
    free = []
    for cy in range(ATLAS_H // BLOCK_PX):
        for cx in range(ATLAS_W // BLOCK_PX):
            if not near[cy * BLOCK_PX:(cy + 1) * BLOCK_PX, cx * BLOCK_PX:(cx + 1) * BLOCK_PX].any():
                free.append((cx, cy))
    picked = []
    for c in free:
        if all(abs(c[0] - q[0]) > 1 or abs(c[1] - q[1]) > 1 for q in picked):
            picked.append(c)
        if len(picked) == len(GEAR_TEXELS):
            break
    if len(picked) < len(GEAR_TEXELS):
        raise SystemExit(f"the gutter has room for {len(picked)} of {len(GEAR_TEXELS)} gear blocks")
    BLOCK_AT.clear()
    for name, (cx, cy) in zip(GEAR_TEXELS, picked):
        BLOCK_AT[name] = (cx * BLOCK_PX, cy * BLOCK_PX)
    log(f"gutter: {int((~cov).sum())} texels untouched by any island; blocks at {BLOCK_AT}")
    return cov


def put_blocks(atlas):
    for name, (ramp, idx) in GEAR_TEXELS.items():
        x0, y0 = BLOCK_AT[name]
        assert not atlas[y0:y0 + BLOCK_PX, x0:x0 + BLOCK_PX].any(), f"block {name} is not on black texels"
        atlas[y0:y0 + BLOCK_PX, x0:x0 + BLOCK_PX] = np.clip(palette_srgb(ramp, idx) * GEAR_GAIN, 0, 255).round().astype(np.uint8)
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


def joint_ball_triangles(body):
    """The uniform's joint balls: the importer leaves a 72-triangle icosphere at each joint (shoulders, elbows, hips, knees), a
    closed component of its own. Two of them are bound to the spine at the shoulders, inside the carrier's band and so inside its
    footprint, and the first rework recoloured them: they are the fists and shoulders of the figure, not the carrier."""
    P, T = body.pos["uniform"], body.idx["uniform"]
    key = lambda v: tuple(np.round(P[v] * 1e4).astype(int))
    par = {}

    def find(x):
        while par.setdefault(x, x) != x:
            par[x] = par[par[x]]
            x = par[x]
        return x

    for t in T:
        k0 = key(t[0])
        for v in t[1:]:
            par[find(key(v))] = find(k0)
    comp = {}
    for k, t in enumerate(T):
        comp.setdefault(find(key(t[0])), []).append(k)
    return {k for ks in comp.values() if len(ks) == JOINT_BALL_TRIS for k in ks}


def carrier_triangles(body, m):
    """The uniform triangles of the man's Meshy plate carrier, by geometry, as (core, soft). CORE: a triangle with a spine vertex
    (and no forearm, pelvis or hip vertex) whose centroid is in the carrier's band of heights, less the keffiyeh's drape (the column
    about his neck, above CARRIER_NECK_U within CARRIER_NECK_L of his centre line, which is NECK: the drape's own tan is left, and
    only the pad's orange is taken, by CARRIER_NECK_SAT): recoloured whole. SOFT: the importer bound the
    back panel and the shoulder pads to the UPPER ARM bones (it weights by nearest bone), so an upper-arm triangle in the band
    is carrier only where its texel is: recoloured by the strict texel weight (`carrier_weight`), which leaves the sleeve."""
    P, J, T = body.pos["uniform"], body.jt["uniform"], body.idx["uniform"]
    F = body.to_fig(m, P)
    core, soft, neck = [], [], []
    balls = joint_ball_triangles(body)
    for k, t in enumerate(T):
        if body.man_of_joint[J[t[0]]] != m or k in balls:
            continue
        bn = {body.bone_of_joint[J[v]] for v in t}
        c = F[t].mean(0)
        if not (CARRIER_U[0] <= c[2] <= CARRIER_U[1]):
            continue
        if bn & {"forearm_L", "forearm_R", "pelvis", "hip_L", "hip_R"}:
            continue
        if "spine" in bn:
            if c[2] > CARRIER_NECK_U and abs(c[1]) < CARRIER_NECK_L:
                nw = np.cross(P[t[1]] - P[t[0]], P[t[2]] - P[t[0]])
                nw /= max(np.linalg.norm(nw), 1e-12)
                # the drape's own faces stand upright; the collar yoke the carrier shows over it faces up and out
                (soft if nw[1] > CARRIER_YOKE_UP else neck).append(k)
                continue
            (core if c[2] >= CARRIER_HEM_U else soft).append(k)
        elif bn <= {"upperarm_L", "upperarm_R"}:
            # the importer weights the back panel (near his centre line) and the shoulder pads (high) to the upper arm; everything
            # else on that bone is arm, and the fists hang on it too: not the carrier
            if (abs(c[1]) < CARRIER_PANEL_L and c[2] <= CARRIER_PANEL_U) or (c[2] >= CARRIER_PAD_U and abs(c[1]) < CARRIER_ARM_L):
                soft.append(k)
    return core, soft, neck


def carrier_weight(img, sat_lo=None, sat_hi=None, dark=None):
    """Per texel, how much of it is plate carrier, 0 to 1, by the strict test: saturated warm tan or orange, or near black
    (img float RGB [n, 3]). Returns (weight, luminance)."""
    mx, mn = img.max(1), img.min(1)
    sat = (mx - mn) / np.maximum(mx, 1.0)
    lum = img @ np.array([0.299, 0.587, 0.114])
    warm = (img[:, 0] >= img[:, 1]) & (img[:, 1] >= img[:, 2] - 4.0)
    lo, hi = (CARRIER_SAT if sat_lo is None else (sat_lo, sat_hi))
    w_tan = np.clip((sat - lo) / (hi - lo), 0, 1) * warm
    dk = CARRIER_DARK if dark is None else dark
    w_dark = np.clip((dk[1] - lum) / (dk[1] - dk[0]), 0, 1)
    return np.maximum(w_tan, w_dark), lum


def paint_body(atlas, body, m, stats):
    """Recolour the carrier's whole footprint to the dust-brown `CARRIER_KEY`, then paint the four pockets on its front and the two
    shoulder straps. The two men share the uv set, so one man's triangles paint both."""
    a, b, c, tri_ix, bones, nrm = body.trunk(m, bones=("spine",))
    UV = body.uv["uniform"]
    T = body.idx["uniform"]
    H, W = ATLAS_H, ATLAS_W
    compose_base = atlas.copy()
    base = atlas.astype(float)
    cen = (a + b + c) / 3
    core, soft, neck = carrier_triangles(body, m)
    foot = np.zeros((H, W), bool)
    softm = np.zeros((H, W), bool)
    neckm = np.zeros((H, W), bool)
    for ks, dst in ((core, foot), (soft, softm), (neck, neckm)):
        for k in ks:
            tx = tri_texels(UV[T[k]], W, H)
            if tx is not None:
                dst[tx[1], tx[0]] = True
    # A texel the carrier shares with any other triangle (the other men's non-carrier triangles, the boots, face, keffiyeh, rifle) is
    # not the carrier's: islands overlap in this atlas, and the first rework bled colour into the fists and the sleeves that way.
    mine = set()
    for mm in MEN:
        c_, s_, n_ = carrier_triangles(body, mm)
        mine.update(c_ + s_ + n_)
    others = np.zeros((H, W), bool)
    corpse = np.zeros((H, W), bool)                     # the dead man's own triangles (`death_root`, 554 a man): see below
    pins = []
    Jn = body.jt["uniform"]
    for name in body.prims:
        UVn, Tn = body.uv[name], body.idx[name]
        for k in range(len(Tn)):
            if name == "uniform" and k in mine:
                continue
            is_corpse = name == "uniform" and all(body.bone_of_joint[Jn[v]] == "death_root" for v in Tn[k])
            tx = tri_texels(UVn[Tn[k]], W, H, grow=0.0)
            if is_corpse:
                # GH-2799: the militia's corpse is bound to `death_root` and its own uvs land on 40% of the carrier's footprint
                # (it is the same bake: the dead man wears the same carrier). Those texels are NOT another part's: they take the
                # strict texel test below (warm tan or near black), exactly as a soft triangle's do, so the dead man is recoloured
                # where he IS carrier and keeps every other texel. Every non-corpse non-carrier triangle still guards its texels.
                if tx is not None:
                    corpse[tx[1], tx[0]] = True
                continue
            if tx is not None:
                others[tx[1], tx[0]] = True
            # a triangle whose uvs are pinned to a point (the joint balls: the fists, the elbows) covers no texel centre but owns the
            # texel under its corners: the first rework recoloured the fists through exactly this
            q = UVn[Tn[k]] * np.array([W, H])
            for cx, cy in q:
                x0, y0 = int(cx), int(cy)
                others[max(y0 - 1, 0):y0 + 2, max(x0 - 1, 0):x0 + 2] = True
            if np.ptp(q, axis=0).max() < 1.0:                      # pinned to one texel: widen it, so the JPEG keeps its colour
                pins.append((int(q[0][0]), int(q[0][1])))
    stats["shared_texels_kept"] = int((others & (foot | softm | neckm)).sum())
    stats["corpse_shared_texels"] = int((corpse & ~others & (foot | softm | neckm)).sum())
    foot &= ~others
    softm &= ~others
    neckm &= ~others
    softm &= ~foot
    neckm &= ~foot & ~softm
    # a footprint texel the corpse also samples is recoloured by the strict texel test only (never forced whole)
    foot_forced = foot & ~corpse
    carrier = np.isin(tri_ix, core)
    ys, xs = np.nonzero(foot | softm | neckm)
    px = base[ys, xs]
    ws, lum = carrier_weight(px)
    wn, _ = carrier_weight(px, *CARRIER_NECK_SAT)
    wc, _ = carrier_weight(px, *CARRIER_CORPSE_SAT, CARRIER_CORPSE_DARK)
    w = np.where(foot_forced[ys, xs], 1.0, np.where(neckm[ys, xs], wn, np.where(foot[ys, xs], wc, ws)))
    lref = float(np.percentile(lum[(lum > CARRIER_DARK[1]) & (w > 0.5)], 55))
    carrier_rgb = palette_srgb(*CARRIER_KEY) * GEAR_GAIN
    k_lum = np.clip(lum / lref, 0.22, 1.5)
    recol = carrier_rgb[None, :] * k_lum[:, None]
    img = base.copy()
    img[ys, xs] = px * (1 - w[:, None]) + recol * w[:, None]
    stats["footprint_texels"] = int(foot.sum() + softm.sum() + neckm.sum())
    stats["recoloured_texels"] = int((w > 0.5).sum())
    stats["lref"] = lref
    # the pockets, on the front-facing carrier triangles
    painted = np.zeros((H, W), bool)
    sl, sv = arc_table(body, m)
    cb = np.concatenate([a, b, c])
    cb = cb[(cb[:, 2] > 1.05) & (cb[:, 2] < 1.30)]
    l_mid = (cb[:, 1].min() + cb[:, 1].max()) / 2
    stats["l_mid"] = float(l_mid)
    for k in np.flatnonzero(carrier & (cen[:, 2] > 0)):
        if nrm[k, 0] < 0.15:
            continue
        tx = tri_texels(UV[T[tri_ix[k]]], W, H)
        if tx is None:
            continue
        xs_, ys_, bc = tx
        P = bc[:, 0:1] * a[k] + bc[:, 1:2] * b[k] + bc[:, 2:3] * c[k]
        s_ = np.interp(P[:, 1] - l_mid, sl, sv)
        col = paint_texel(s_, P[:, 2], P, nrm[k], xs_, ys_)
        if col is None:
            continue
        mask, rgb = col
        img[ys_[mask], xs_[mask]] = rgb
        painted[ys_[mask], xs_[mask]] = True
    # the harness straps, painted over every carrier triangle (core, soft and the neck's) the band crosses
    strap_n = 0
    P_all, J_all = body.pos["uniform"], body.jt["uniform"]
    Fall = body.to_fig(m, P_all)
    for k in list(core) + list(soft) + list(neck):
        t = T[k]
        va, vb_, vc_ = Fall[t[0]], Fall[t[1]], Fall[t[2]]
        nw = np.cross(P_all[t[1]] - P_all[t[0]], P_all[t[2]] - P_all[t[0]])
        nw /= max(np.linalg.norm(nw), 1e-12)
        nf = np.array([nw[0], nw[2], nw[1]])
        if abs(nf[1]) > 0.8:                                   # faces sideways: an arm hole's wall, not a strap's face
            continue
        tx = tri_texels(UV[t], W, H)
        if tx is None:
            continue
        xs_, ys_, bc = tx
        P = bc[:, 0:1] * va + bc[:, 1:2] * vb_ + bc[:, 2:3] * vc_
        col = paint_strap(P, nf, xs_, ys_)
        if col is None:
            continue
        mask, rgb = col
        img[ys_[mask], xs_[mask]] = rgb
        strap_n += int(mask.sum())
    stats["strap_texels"] = strap_n
    # the grown edge of a painted triangle reaches into a neighbour island: whatever the carrier does not own keeps its own texel.
    # The clamp below undoes those texels, so it MEASURES them first: a paint pass that spills onto a fist or a sleeve would be hidden
    # by the clamp itself, and shows up here as a count over SPILL_CEILING.
    spill_pre = np.abs(img - base).max(2) > 0
    img = np.where(others[..., None], base, img)
    # and what the DEAD man owns that is not carrier-coloured keeps its texel, whether the recolour or a pocket or strap reached it
    w_all, _ = carrier_weight(base.reshape(-1, 3))
    w_loose, _ = carrier_weight(base.reshape(-1, 3), *CARRIER_CORPSE_SAT, CARRIER_CORPSE_DARK)
    keep_corpse = corpse & (np.where(foot, w_loose.reshape(H, W), w_all.reshape(H, W)) < 0.5)
    img = np.where(keep_corpse[..., None], base, img)
    stats["corpse_kept_texels"] = int((keep_corpse & (foot | softm | neckm | painted)).sum())
    protected = others | keep_corpse
    stats["clamp_undone_texels"] = int((spill_pre & protected).sum())
    log(f"the clamp undid {stats['clamp_undone_texels']} texels the paint reached on a part the carrier does not own (ceiling {SPILL_CEILING})")
    if stats["clamp_undone_texels"] > SPILL_CEILING:
        raise SystemExit(f"a paint pass spilled onto {stats['clamp_undone_texels']} texels of another part (ceiling {SPILL_CEILING}): fists, forearms or another part")
    # a texel a pinned triangle (a fist, an elbow) samples is the whole of its colour: spread it over 5 x 5 so the JPEG's chroma
    # blocks, which the recoloured islands around it would otherwise pull toward the carrier colour, keep it
    pin_blocks = np.zeros((H, W), bool)                  # the spread is deliberate (a pinned texel's own colour), so the check skips it
    for x0, y0 in pins:
        img[max(y0 - 2, 0):y0 + 3, max(x0 - 2, 0):x0 + 3] = base[y0, x0]
        pin_blocks[max(y0 - 2, 0):y0 + 3, max(x0 - 2, 0):x0 + 3] = True
    stats["pinned_texels"] = len(set(pins))
    atlas[:] = np.clip(img, 0, 255).round().astype(np.uint8)
    # post-condition, run on every build AFTER the last write to the atlas: no texel owned by a non-carrier triangle (fists, forearms,
    # other men's cloth, boots, face, keffiyeh, the dead man's non-carrier cloth) differs from the bake's
    if (atlas != compose_base).any(axis=2)[protected & ~pin_blocks].any():
        raise SystemExit("the carrier recolour reached a texel the carrier does not own (hands, forearms or another part)")
    stats["painted_texels"] = int(painted.sum())
    return painted


def paint_strap(P, nf, xs, ys):
    """Texels of a 38 mm harness strap: over each shoulder from the chest rig's top corner (front, u from 1.20), across the shoulder,
    and down the back converging on the spine; (mask, rgb) or None. Position P is in the man's frame (f, l, u)."""
    f, l, u = P[:, 0], P[:, 1], P[:, 2]
    al = np.abs(l)
    back = nf[0] < -0.15
    # the strap's centre line l(u): STRAP_L over the shoulder and down the front; on the back it runs in to 0.6 of that by u 1.12
    centre = np.where(back, STRAP_L * np.clip(0.6 + 0.4 * (u - 1.12) / (1.36 - 1.12), 0.6, 1.0), STRAP_L)
    on = (np.abs(al - centre) < STRAP_W / 2) & (u > np.where(back, 1.12, 1.20)) & (u < 1.45)
    if not on.any():
        return None
    dark = palette_srgb("dust", 6) * 1.05
    edge = np.abs(np.abs(al - centre) - (STRAP_W / 2 - 0.004)) < 0.0012
    dash = (np.floor(u / 0.005).astype(int) % 2 == 0)
    weave = 0.94 + 0.06 * hash01((al * 700).astype(int), (u * 700).astype(int), 17)
    col = dark[None, :] * weave[:, None]
    col = np.where((edge & dash)[:, None], palette_srgb("dust", 3)[None, :] * 0.95, col)
    return on, col[on]


def blend(c0, c1, k):
    return c0 * (1 - k)[:, None] + c1 * k[:, None]


def paint_texel(s, u, P, n, xs, ys):
    """Colour for the texels at arc position s (m) and height u (m), or None. Dust-brown pockets, darker flaps, stitching."""
    dust_mid = palette_srgb(*CARRIER_KEY)
    dust_dark = palette_srgb("dust", 6)
    dust_light = palette_srgb("dust", 3)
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
        base_col = np.where(on_pocket[:, None], dust_mid * 1.18, dust_dark * 0.75)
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
        base_col = np.where((st_v | st_f)[:, None], dust_light * 0.95, base_col)
        # the toggle: a 9 mm dark disc at the flap's middle (gunmetal[3] at 0.8)
        cx = (xin - pw / 2)
        cu = u - (RIG_FLAP_U[0] + 0.030)
        tog = in_flap & (cx * cx + cu * cu < 0.0045 ** 2)
        base_col = np.where(tog[:, None], palette_srgb("gunmetal", 3) * 0.8, base_col)
        # a wear of the canvas: faint sun-faded patches
        fade = 1.0 + 0.10 * (hash01((s * 120).astype(int), (u * 120).astype(int), 3) - 0.5)
        base_col = base_col * fade[:, None]
        out = np.where(in_panel[:, None], base_col, out)
        mask |= in_panel
    if not mask.any():
        return None
    return mask, out[mask]


# ---- the graft --------------------------------------------------------------------------------------------------------------
def build_gear(g):
    """The gear of both men, in each man's own frame: (body, {mesh name: Mesh}, {mesh name: tris}, info): the one mesh is the rifle's `sling`, on the rifle's joint."""
    body = Body(g)
    meshes = {"sling": Mesh()}
    tris = {"sling": []}
    info = {}
    # the joint the rifle is bound to in the pre-motion file, per man
    wj = {}
    for m in MEN:
        ks = np.unique(body.jt["weapon"][[body.man_of_joint[k] == m for k in body.jt["weapon"]]])
        assert len(ks) == 1, ks
        wj[m] = int(ks[0])
    for m in MEN:
        info[m] = {"sling": build_sling(body, m, meshes["sling"], tris["sling"], wj[m])}
    return body, meshes, tris, info


def pre_motion_glb():
    return Glb(subprocess.check_output(["git", "-C", REPO, "show", f"{BASE_REV}:art/meshes/militia_cell.glb"]))


def mesh_prim(g, body, m_, mesh, tris, name):
    """One gear mesh as a glTF primitive, in world, rigid on the joints it was built for; also returns its triangle count."""
    P, N, block, J = mesh.arrays()
    owner = np.array([body.man_of_joint[k] for k in J])
    Pw = P.copy()
    Nw = N.copy()
    for m in MEN:
        sel = owner == m
        Pw[sel] = body.from_fig(m, P[sel])
        Nw[sel] = np.c_[N[sel][:, 0], N[sel][:, 2], N[sel][:, 1]]
    UVg = np.array([block_uv(b_) for b_ in block])
    # the quads were wound counter-clockwise in the figure's mirrored frame: set every face to agree with its own normal in world
    tri_a = np.array(tris, np.uint32)
    gn = np.cross(Pw[tri_a[:, 1]] - Pw[tri_a[:, 0]], Pw[tri_a[:, 2]] - Pw[tri_a[:, 0]])
    vn = Nw[tri_a].sum(1)
    flip = (gn * vn).sum(1) < 0
    tri_a[flip] = tri_a[flip][:, [0, 2, 1]]
    log(f"{name}: faces re-wound for world handedness: {int(flip.sum())} of {len(tri_a)}")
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
        "indices": g.append(tri_a.reshape(-1).astype(np.uint32), 5125, "SCALAR", 34963),
        "mode": 4,
        "material": 0,
    }
    return prim, len(P), len(tris)


def main():
    g = pre_motion_glb()
    j = g.j
    body, meshes, tris, info = build_gear(g)
    # the atlas: the gutter first (it needs the untouched islands), then the carrier, then the blocks
    cov = find_gutter(body)
    atlas = compose_atlas(g.image_bytes(0))
    stats = {}
    paint_body(atlas, body, "mil0", stats)
    log(f"carrier footprint {stats['footprint_texels']} texels, {stats['recoloured_texels']} recoloured (luminance reference {stats['lref']:.0f}), "
        f"{stats['painted_texels']} pocket texels, centre line at l = {stats['l_mid']:.3f} m")
    put_blocks(atlas)
    buf = io.BytesIO()
    Image.fromarray(atlas).save(buf, "JPEG", quality=JPEG_QUALITY, subsampling=2, optimize=True)
    jpeg = buf.getvalue()
    log(f"atlas {ATLAS_W} x {ATLAS_H} JPEG {len(jpeg)} bytes")
    # the new image replaces the old one's bytes (the old view stays unreferenced; gltf-transform drops it); body uvs untouched
    while len(g.bin) % 4:
        g.bin.append(0)
    g.j["bufferViews"].append({"buffer": 0, "byteOffset": len(g.bin), "byteLength": len(jpeg)})
    g.bin += jpeg
    j["images"][0]["bufferView"] = len(j["bufferViews"]) - 1

    rig = next(n for n in j["nodes"] if n.get("name") == "rig")
    # keep the role meshes in the order the file lists them: boot, face, keffiyeh, uniform, webbing, sling, weapon
    pos = rig["children"].index(next(i for i, n in enumerate(j["nodes"]) if n.get("name") == "weapon"))
    total = 0
    for name in ("sling",):
        prim, nv, nt = mesh_prim(g, body, None, meshes[name], tris[name], name)
        log(f"{name}: {nv} vertices, {nt} triangles ({nt // len(MEN)} a man, {nv // len(MEN)} vertices a man)")
        total += nt
        j["meshes"].append({"name": name, "primitives": [prim]})
        j["nodes"].append({"name": name, "mesh": len(j["meshes"]) - 1, "skin": 0, "extras": {"rl_role": "webbing"}})
        rig["children"].insert(pos, len(j["nodes"]) - 1)
        pos += 1
    log(f"gear: {total} triangles in the file ({total // len(MEN)} a man)")
    g.write(OUT)
    log(f"wrote {OUT} ({os.path.getsize(OUT)} bytes)")
    return info


if __name__ == "__main__":
    main()
