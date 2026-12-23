"""The Sarim Heavy MG Team before the motion pass (GH-2802 plan step 3): two men of the shipped B3 militia figure, the
code-built gun twice, the tripod spread and folded, and the ammunition box twice, on one 3072 x 1024 atlas.

    python3 tools/units/hmg_team_build.py        # writes art/meshes/hmg_team.glb (pre-motion, clips of the base)
    pnpm motion:meshes -- --id=hmg_team --base=13f667ff+militia-gear+hmg
    pnpm gait:meshes -- --id=hmg_team
    pnpm encode:meshes

The men are `13f667ff+militia-gear`, regenerated here by `militia_cell_gear.py` into a temporary folder and refused
unless its hash is the one step 1 proved. They are a copy: no vertex, joint or clip of theirs is changed. `mil0` is
the gunner (`hmg_gun`), `mil1` the loader (`hmg_load`). Only their UVs move, into the first two thirds of the atlas.

The gear is rigid, each piece on one of six new joints, and each copy is hidden by scale outside its clips:

  prop              the tripod (spread) and the cradle         every clip but move and moveFire
  prop_gun       the gun on the tripod, beside prop         with prop
  prop_box           the box on the ground, beside prop         with prop
  hmg_carry_gun     the gun on the gunner's right shoulder     move, moveFire
  hmg_carry_tripod  the folded tripod on the loader's left     move, moveFire
  hmg_carry_box     the box in the loader's right hand         move, moveFire

The plan names the gun joints `hmg_gun_dep` and `hmg_gun_carry`. Those begin with the gunner's own prefix `hmg_gun_`,
which the pinned step, the gait measure and the squad rig read as "one of this man's bones", so they are renamed.

The rest placement of the carried gear is only a start: `tools/src/meshes/motion/hmg-team.ts` poses every clip.
Needs python3 with numpy and Pillow, and `art/parts/hmg_team/` (`hmg_part.py`).
"""
import contextlib
import hashlib
import io
import json
import os
import sys
import tempfile

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import militia_cell_gear as militia  # noqa: E402

PARTS = os.path.join(REPO, "art", "parts", "hmg_team")
OUT = os.path.join(REPO, "art", "meshes", "hmg_team.glb")
BASE_SHA256 = "9fda17bf5077005028d070a4798a815da2e4de1d6bd448eccfebfa996e8583c9"  # step 1's proof
MEN = {"mil0": "hmg_gun", "mil1": "hmg_load"}
BODY_W, TILE_W, ATLAS_H = 2048, 1024, 1024
ATLAS_W = BODY_W + TILE_W
JPEG_QUALITY = 95                     # the men's bake is re-encoded once: high, and without chroma subsampling

# team frame, glTF metres: +X forward, +Y up, +Z anatomical right (which the figures' own `_L`/`_R` names do not follow)
PROP_AT = (0.45, 0.0, 0.0)            # the ground under the socket
#: carried gear at rest, from the man's own shoulder joint: up, and toward his neck. The motion pass poses it in every
#: clip it is drawn in, so this is only where the bind pose has it.
SHOULDER_SEAT_UP = 0.20
SHOULDER_SEAT_IN = 0.05
#: where the carried gun meets the shoulder, in the gun's frame: on the bore just ahead of the receiver, so the rest of
#: the barrel is within a hand's reach (`barrel_hold`, 0.35 m on) and the receiver rides behind
GUN_BALANCE = (0.20, 0.195, 0.0)
#: the slung rifle: its middle at this height, this far off the back, the muzzle this far from upright toward the free
#: shoulder
SLING_AT_Y = 1.17
SLING_OFF_BACK = 0.004
SLING_LEAN_DEG = 30

DEPLOYED = ("idle", "fire", "down", "wreck")
CARRIED = ("move", "moveFire")


def log(msg):
    print(f"[hmg_team_build] {msg}", flush=True)


def base_bytes():
    """`13f667ff+militia-gear`, regenerated into a temporary folder: the shipped militia file is not touched."""
    with tempfile.TemporaryDirectory() as tmp:
        keep, militia.OUT = militia.OUT, os.path.join(tmp, "base.glb")
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                militia.main()
            with open(militia.OUT, "rb") as fh:
                raw = fh.read()
        finally:
            militia.OUT = keep
    sha = hashlib.sha256(raw).hexdigest()
    if sha != BASE_SHA256:
        raise SystemExit(f"the base is {sha}, not the {BASE_SHA256} that step 1 proved: prove it again first")
    return raw


# ---------------------------------------------------------------- nodes

def quat_matrix(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def matrix_quat(m):
    w = np.sqrt(max(0.0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
    x = np.sqrt(max(0.0, 1 + m[0, 0] - m[1, 1] - m[2, 2])) / 2
    y = np.sqrt(max(0.0, 1 - m[0, 0] + m[1, 1] - m[2, 2])) / 2
    z = np.sqrt(max(0.0, 1 - m[0, 0] - m[1, 1] + m[2, 2])) / 2
    x = np.copysign(x, m[2, 1] - m[1, 2])
    y = np.copysign(y, m[0, 2] - m[2, 0])
    z = np.copysign(z, m[1, 0] - m[0, 1])
    return [float(x), float(y), float(z), float(w)]


def local_matrix(node):
    out = np.eye(4)
    out[:3, :3] = quat_matrix(node.get("rotation", [0, 0, 0, 1])) * np.array(node.get("scale", [1, 1, 1]))
    out[:3, 3] = node.get("translation", [0, 0, 0])
    return out


def world_matrix(j, index):
    parent = {c: i for i, n in enumerate(j["nodes"]) for c in n.get("children", [])}
    m = local_matrix(j["nodes"][index])
    while index in parent:
        index = parent[index]
        m = local_matrix(j["nodes"][index]) @ m
    return m


def node_index(j, name):
    found = [i for i, n in enumerate(j["nodes"]) if n.get("name") == name]
    if len(found) != 1:
        raise SystemExit(f"{len(found)} nodes named {name}")
    return found[0]


def sides(j, man):
    """{'right': 'L' or 'R', 'left': ...}: which of a man's suffixes is on his anatomical right. He faces +X, so right is
    +Z; on these figures the bones named `_R` are on his LEFT, so the names are not to be trusted."""
    z = {s: world_matrix(j, node_index(j, f"{man}_upperarm_{s}"))[2, 3] for s in ("L", "R")}
    right = max(z, key=z.get)
    return {"right": right, "left": "L" if right == "R" else "R"}


def at_of(j, name):
    return world_matrix(j, node_index(j, name))[:3, 3]


def add_joint(g, name, parent, at):
    """A new joint under `parent`, at `at` in the team frame with no turn at rest. Returns its skin slot."""
    j = g.j
    world = np.eye(4)
    world[:3, 3] = at
    local = np.linalg.inv(world_matrix(j, node_index(j, parent))) @ world
    j["nodes"].append({"name": name, "translation": [float(v) for v in local[:3, 3]], "rotation": matrix_quat(local[:3, :3])})
    index = len(j["nodes"]) - 1
    j["nodes"][node_index(j, parent)].setdefault("children", []).append(index)
    skin = j["skins"][0]
    ibm = g.acc(skin["inverseBindMatrices"]).reshape(-1, 16)
    inverse = np.linalg.inv(world).T.reshape(1, 16)          # column-major
    if not np.allclose(world_matrix(j, index), world, atol=1e-6):
        raise SystemExit(f"{name}: at rest it is not where it was put")
    skin["joints"].append(index)
    skin["inverseBindMatrices"] = g.append(np.concatenate([ibm, inverse]).astype(np.float32), 5126, "MAT4")
    return len(skin["joints"]) - 1


def add_scale_tracks(g, node, per_clip):
    """A one-key scale track on `node` in every clip: 1 where `per_clip(clip)`, else 0."""
    j = g.j
    for anim in j["animations"]:
        value = 1.0 if per_clip(anim["name"]) else 0.0
        times = g.append(np.zeros((1, 1), np.float32), 5126, "SCALAR")
        out = g.append(np.full((1, 3), value, np.float32), 5126, "VEC3")
        anim["samplers"].append({"input": times, "output": out, "interpolation": "LINEAR"})
        anim["channels"].append({"sampler": len(anim["samplers"]) - 1, "target": {"node": node, "path": "scale"}})


# ---------------------------------------------------------------- geometry

def read_part(stem):
    """{node name: (positions, normals, uvs, indices)} of a part GLB, its uvs moved into the atlas's last third."""
    with open(os.path.join(PARTS, f"{stem}.glb"), "rb") as fh:
        g = militia.Glb(fh.read())
    out = {}
    for n in g.j["nodes"]:
        if "mesh" not in n:
            continue
        prim = g.j["meshes"][n["mesh"]]["primitives"][0]
        a = prim["attributes"]
        uv = g.acc(a["TEXCOORD_0"]).astype(float)
        uv[:, 0] = (BODY_W + uv[:, 0] * TILE_W) / ATLAS_W
        out[n["name"]] = (g.acc(a["POSITION"]).astype(float), g.acc(a["NORMAL"]).astype(float), uv,
                          g.acc(prim["indices"])[:, 0].astype(int))
    return out


class Gear:
    """The gear's vertices per role mesh, each bound rigidly to one joint."""

    def __init__(self):
        self.roles = {}

    def add(self, role, piece, shift, slot):
        pos, nrm, uv, idx = piece
        rows = self.roles.setdefault(role, {"pos": [], "nrm": [], "uv": [], "jt": [], "idx": [], "n": 0})
        rows["pos"].append(pos + np.array(shift))
        rows["nrm"].append(nrm)
        rows["uv"].append(uv)
        rows["jt"].append(np.full(len(pos), slot))
        rows["idx"].append(idx + rows["n"])
        rows["n"] += len(pos)


def gear_attributes(rows):
    n = rows["n"]
    joints = np.zeros((n, 4), np.uint8)
    joints[:, 0] = np.concatenate(rows["jt"])
    weights = np.zeros((n, 4), np.float32)
    weights[:, 0] = 1.0
    return {"POSITION": np.concatenate(rows["pos"]), "NORMAL": np.concatenate(rows["nrm"]),
            "TEXCOORD_0": np.concatenate(rows["uv"]), "JOINTS_0": joints, "WEIGHTS_0": weights}, np.concatenate(rows["idx"])


def write_prim(g, attrs, idx):
    kinds = {"POSITION": (5126, "VEC3"), "NORMAL": (5126, "VEC3"), "TEXCOORD_0": (5126, "VEC2"),
             "JOINTS_0": (5121, "VEC4"), "WEIGHTS_0": (5126, "VEC4")}
    return ({name: g.append(arr, *kinds[name], 34962) for name, arr in attrs.items()},
            g.append(idx.astype(np.uint32).reshape(-1, 1), 5125, "SCALAR", 34963))


def rows_of(g, role):
    """A role mesh's primitive and its attributes, read."""
    node = next(n for n in g.j["nodes"] if n.get("name") == role and "mesh" in n)
    prim = g.j["meshes"][node["mesh"]]["primitives"][0]
    return prim, {name: g.acc(i) for name, i in prim["attributes"].items()}


def sling_rifles(g):
    """Each man's own rifle and sling off his forearm and onto his back, rigid on his spine: his hands are for the load."""
    j = g.j
    names = [j["nodes"][k]["name"] for k in j["skins"][0]["joints"]]
    prims = {role: rows_of(g, role) for role in ("weapon", "sling", "uniform")}
    uni = prims["uniform"][1]
    for man, away in (("hmg_gun", -1.0), ("hmg_load", 1.0)):     # the muzzle goes to the shoulder that carries nothing
        side = sides(j, man)
        spine = names.index(f"{man}_spine")
        held = {names.index(f"{man}_forearm_{s}") for s in ("L", "R")}
        gun = prims["weapon"][1]
        mine = np.isin(gun["JOINTS_0"][:, 0], list(held))
        if len(set(gun["JOINTS_0"][mine, 0])) != 1:
            raise SystemExit(f"{man}: his rifle is not on one forearm")
        pts = gun["POSITION"][mine].astype(float)
        mid = pts.mean(0)
        axes = np.linalg.svd(pts - mid)[2]
        along = axes[0] * np.sign(axes[0][0])                    # the muzzle end is the one toward +X
        broad = axes[1]
        have = np.column_stack([along, broad, np.cross(along, broad)])
        root = at_of(j, f"{man}_root")
        toward = away * (1.0 if world_matrix(j, node_index(j, f"{man}_upperarm_{side['right']}"))[2, 3] > root[2] else -1.0)
        lean = np.radians(SLING_LEAN_DEG)
        up = np.array([0.0, np.cos(lean), np.sin(lean) * toward])
        flat = np.array([0.0, -np.sin(lean) * toward, np.cos(lean)])
        want = np.column_stack([up, flat, np.cross(up, flat)])
        turn = want @ have.T
        # the back's surface, sampled finer than its vertices (the man is low in triangles)
        tri = g.acc(prims["uniform"][0]["indices"])[:, 0].astype(int).reshape(-1, 3)
        tri = tri[(uni["JOINTS_0"][tri, 0] == spine).all(1)]
        u, v = np.meshgrid(np.linspace(0, 1, 7), np.linspace(0, 1, 7))
        keep = (u + v) <= 1
        weights = np.stack([u[keep], v[keep], 1 - u[keep] - v[keep]], 1)
        skin = np.einsum("wk,tkc->twc", weights, uni["POSITION"][tri].astype(float)).reshape(-1, 3)
        to = np.array([0.0, SLING_AT_Y, root[2]])
        placed = to + (pts - mid) @ turn.T
        # slide the turned rifle forward until its nearest point is SLING_OFF_BACK off the back behind it
        gaps = []
        for q in placed:
            near = skin[(np.abs(skin[:, 1] - q[1]) < 0.03) & (np.abs(skin[:, 2] - q[2]) < 0.03), 0]
            if len(near):
                gaps.append(near.min() - q[0])
        to[0] = min(gaps) - SLING_OFF_BACK
        for role in ("weapon", "sling"):
            attrs = prims[role][1]
            sel = np.isin(attrs["JOINTS_0"][:, 0], list(held))
            attrs["POSITION"] = attrs["POSITION"].astype(float)
            attrs["NORMAL"] = attrs["NORMAL"].astype(float)
            attrs["POSITION"][sel] = to + (attrs["POSITION"][sel] - mid) @ turn.T
            attrs["NORMAL"][sel] = attrs["NORMAL"][sel] @ turn.T
            attrs["JOINTS_0"][sel, 0] = spine
        log(f"{man}: rifle slung at x {to[0]:.3f} from {len(gaps)} points of the back, muzzle toward z {toward:+.0f}")
    for role in ("weapon", "sling"):
        prim, attrs = prims[role]
        prim["attributes"], _ = write_prim(g, attrs, g.acc(prim["indices"])[:, 0].astype(int))


def place_gear(g):
    """The six joints and every piece on them -> {role: rows}."""
    j = g.j
    gun = read_part("dshk")
    tripod = read_part("tripod")
    with open(os.path.join(PARTS, "points.json")) as fh:
        points = json.load(fh)
    socket = np.array(points["tripod"]["socket"])
    prop = np.array(PROP_AT)
    box_at = prop + np.array(points["belt"]["box"])              # on the loader's side; the belt goes to it
    deployed = prop + socket                                    # the gun's origin when it stands

    shoulder = {}
    for man, side_name in (("hmg_gun", "right"), ("hmg_load", "left")):
        joint = at_of(j, f"{man}_upperarm_{sides(j, man)[side_name]}")
        inward = np.sign(at_of(j, f"{man}_root")[2] - joint[2])
        shoulder[man] = joint + np.array([0.0, SHOULDER_SEAT_UP, inward * SHOULDER_SEAT_IN])
    # the loader's right hand: the far end of that forearm's own vertices
    fore = f"hmg_load_forearm_{sides(j, 'hmg_load')['right']}"
    names = [j["nodes"][k]["name"] for k in j["skins"][0]["joints"]]
    uni = rows_of(g, "uniform")[1]
    arm = uni["POSITION"][uni["JOINTS_0"][:, 0] == names.index(fore)].astype(float)
    far = np.linalg.norm(arm - at_of(j, fore), axis=1)
    hand = arm[far >= np.quantile(far, 0.9)].mean(0)

    slot_prop = add_joint(g, "prop", "rig", prop)
    slot_dep = add_joint(g, "prop_gun", "rig", deployed + np.array(points["gun"]["trunnion"]))
    slot_box = add_joint(g, "prop_box", "rig", box_at)
    slot_gun = add_joint(g, "hmg_carry_gun", "hmg_gun_spine", shoulder["hmg_gun"])
    slot_tripod = add_joint(g, "hmg_carry_tripod", "hmg_load_spine", shoulder["hmg_load"])
    slot_hand = add_joint(g, "hmg_carry_box", fore, hand)

    gear = Gear()
    gear.add("weapon", gun["cradle__weapon"], deployed, slot_prop)
    gear.add("charge", tripod["spread__charge"], prop, slot_prop)
    gear.add("charge", tripod["box__charge"], box_at, slot_box)
    gear.add("weapon", tripod["belt__weapon"], prop, slot_box)           # ends in the box, hidden with it on the march
    carried_gun = shoulder["hmg_gun"] - np.array(GUN_BALANCE)
    for name, piece in sorted(gun.items()):
        if name == "cradle__weapon":                            # the cradle stays with the tripod
            continue
        role = name.split("__")[1]
        gear.add(role, piece, deployed, slot_dep)
        gear.add(role, piece, carried_gun, slot_gun)
    gear.add("charge", tripod["folded__charge"], shoulder["hmg_load"] - np.array(points["folded"]["shoulder"]), slot_tripod)
    gear.add("charge", tripod["box__charge"], hand - np.array(points["box"]["handle"]), slot_hand)

    # three bones side by side, none under another: a shared mount with a bone under it reads as a third man to
    # `liveFigureRoots`, which the death stagger and the ragdoll drive
    for name in ("prop", "prop_gun", "prop_box"):
        add_scale_tracks(g, node_index(g.j, name), lambda clip: clip not in CARRIED)
    for name in ("hmg_carry_gun", "hmg_carry_tripod", "hmg_carry_box"):
        add_scale_tracks(g, node_index(g.j, name), lambda clip: clip in CARRIED)
    return gear.roles


def compose_atlas(body_jpeg):
    body = Image.open(io.BytesIO(body_jpeg)).convert("RGB")
    tile = Image.open(os.path.join(PARTS, "dshk.jpg")).convert("RGB")
    if body.size != (BODY_W, ATLAS_H) or tile.size != (TILE_W, ATLAS_H):
        raise SystemExit(f"atlas inputs are {body.size} and {tile.size}")
    atlas = Image.new("RGB", (ATLAS_W, ATLAS_H))
    atlas.paste(body, (0, 0))
    atlas.paste(tile, (BODY_W, 0))
    buf = io.BytesIO()
    atlas.save(buf, "JPEG", quality=JPEG_QUALITY, subsampling=0, optimize=True)
    out = buf.getvalue()
    back = np.asarray(Image.open(io.BytesIO(out)).convert("RGB"), dtype=float)[:, :BODY_W]
    moved = np.abs(back - np.asarray(body, dtype=float))
    log(f"atlas {ATLAS_W} x {ATLAS_H}, {len(out)} B; the men's texels moved by {moved.mean():.3f} of 255 on average, {moved.max():.0f} at most")
    return out


def main():
    g = militia.Glb(base_bytes())
    j = g.j
    clips = sorted(a["name"] for a in j["animations"])
    if clips != sorted(DEPLOYED + CARRIED):
        raise SystemExit(f"the base's clips are {clips}: say for each new one whether the gun is deployed or carried")
    for node in j["nodes"]:
        head, _, tail = node.get("name", "").partition("_")
        if head in MEN:
            node["name"] = f"{MEN[head]}_{tail}"

    # the men's UVs into the first two thirds
    for mesh in j["meshes"]:
        a = mesh["primitives"][0]["attributes"]
        uv = g.acc(a["TEXCOORD_0"]).astype(float)
        uv[:, 0] *= BODY_W / ATLAS_W
        a["TEXCOORD_0"] = g.append(uv, 5126, "VEC2", 34962)

    sling_rifles(g)
    roles = place_gear(g)
    rig = next(n for n in j["nodes"] if n.get("name") == "rig")
    for role, rows in sorted(roles.items()):
        attrs, idx = gear_attributes(rows)
        node = next((n for n in j["nodes"] if n.get("name") == role and "mesh" in n), None)
        if node is None:
            prim = {"mode": 4, "material": 0}
            j["meshes"].append({"name": role, "primitives": [prim]})
            j["nodes"].append({"name": role, "mesh": len(j["meshes"]) - 1, "skin": 0, "extras": {"rl_role": role}})
            rig["children"].append(len(j["nodes"]) - 1)
        else:
            prim = j["meshes"][node["mesh"]]["primitives"][0]
            old = {name: g.acc(i) for name, i in prim["attributes"].items()}
            old_idx = g.acc(prim["indices"])[:, 0].astype(int)
            idx = np.concatenate([old_idx, idx + len(old["POSITION"])])
            attrs = {name: np.concatenate([old[name].astype(arr.dtype), arr]) for name, arr in attrs.items()}
        prim["attributes"], prim["indices"] = write_prim(g, attrs, idx)
        log(f"{role}: {sum(len(i) for i in rows['idx']) // 3} gear triangles")

    jpeg = compose_atlas(g.image_bytes(0))
    while len(g.bin) % 4:
        g.bin.append(0)
    j["bufferViews"].append({"buffer": 0, "byteOffset": len(g.bin), "byteLength": len(jpeg)})
    g.bin += jpeg
    j["images"][0]["bufferView"] = len(j["bufferViews"]) - 1

    g.write(OUT)
    total = sum(j["accessors"][m["primitives"][0]["indices"]]["count"] // 3 for m in j["meshes"])
    log(f"wrote {os.path.relpath(OUT, REPO)}: {os.path.getsize(OUT)} B, {total} triangles, {len(j['skins'][0]['joints'])} joints")


if __name__ == "__main__":
    main()
