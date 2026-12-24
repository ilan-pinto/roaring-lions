"""The Sarim Observer Team before the motion pass (GH-2803 plan step 3): two men of the shipped B3 militia figure with
the code-built binoculars, neck strap, radio set and whip, on one 2560 x 1024 atlas.

    python3 tools/units/observer_team_build.py     # writes art/meshes/observer_team.glb (pre-motion, clips of the base)
    pnpm motion:meshes -- --id=observer_team --base=13f667ff+militia-gear+observer
    pnpm gait:meshes -- --id=observer_team
    pnpm rest:meshes -- --id=observer_team
    pnpm encode:meshes

The motion pass also gives the team its `fall` (the Sarim Rifles' two, `art/parts/observer_team/falls.json`), and the
rest pass lays the dead down. The corpse bodies this file is built with are scaled away in every clip after that.
Until the unit is registered, `gait:meshes` needs its `RIGGED_UNIT_MESHES` line added for the run.

The men are `13f667ff+militia-gear`, the base the Heavy MG Team's step 1 proved (`hmg_team_build.base_bytes` refuses any
other bytes). No vertex, joint or clip of theirs is changed here; only their UVs move, into the first 2048 px. `mil0` is
the observer (`obs_spot`), `mil1` the radio man (`obs_radio`). Each keeps his own rifle on his own `weapon` joint.

The kit is rigid. Two pieces get a joint of their own, under their man's spine so that they go with him, and no clip
here keys them:

  obs_spot_binos   the binoculars, hung on his chest at rest (the joint at the eyepieces' middle)
  obs_radio_ant    the whip (the joint at its socket)

The set, its harness, handset and fittings are on `obs_radio_spine`; the neck strap on `obs_spot_spine`.

`--parts=<dir> --out=<file>` builds a copy from other parts (the thickened whip, for a picture only). Needs python3 with
numpy and Pillow, and `art/parts/observer_team/` (`observer_kit_part.py`).
"""
import argparse
import io
import json
import os
import sys

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import hmg_team_build as hb  # noqa: E402  (node, joint and buffer helpers, and the proved base)
import militia_cell_gear as militia  # noqa: E402

PARTS = os.path.join(REPO, "art", "parts", "observer_team")
OUT = os.path.join(REPO, "art", "meshes", "observer_team.glb")
MEN = {"mil0": "obs_spot", "mil1": "obs_radio"}
CLIPS = ["down", "fire", "idle", "move", "moveFire", "wreck"]
BODY_W, TILE_W, ATLAS_H = 2048, 512, 1024
ATLAS_W = BODY_W + TILE_W
JPEG_QUALITY = 95

# team frame, glTF metres: +X forward, +Y up, +Z anatomical right
#: the binoculars at rest, from their man's root: the eyepieces' middle, on his chest under the strap
BINOS_HUNG_AT = (0.175, 1.38, -0.133)
#: their frame turned so the barrels hang down, the side that was up facing forward
BINOS_HUNG = np.array([[0.0, 1.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])


def log(msg):
    print(f"[observer_team_build] {msg}", flush=True)


def read_part(parts, stem):
    """{node name: (positions, normals, uvs, indices)} of a part GLB, its uvs moved into the atlas's last 512 px."""
    with open(os.path.join(parts, f"{stem}.glb"), "rb") as fh:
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


def turned(piece, turn):
    pos, nrm, uv, idx = piece
    return pos @ turn.T, nrm @ turn.T, uv, idx


#: how far the dead man's set sits into the highest point of his back under it, m
SET_SINK = 0.03
#: the dead man's whip: this far round from dead ahead toward his own right, degrees, and its tip this high, m
WHIP_LAID_YAW_DEG = 20.0
WHIP_LAID_TIP_Y = 0.012


def turn_between(a, b):
    """The rotation that carries direction `a` onto direction `b` (both unit)."""
    v, c = np.cross(a, b), float(a @ b)
    k = np.array([[0.0, -v[2], v[1]], [v[2], 0.0, -v[0]], [-v[1], v[0], 0.0]])
    return np.eye(3) + k + k @ k / (1.0 + c)


def lay_dead_set(gear, radio, points, corpse, origin, slot):
    """The set, fittings and whip again, on the radio man's corpse (`corpse`: its vertices from his root). The living
    man and everything on him are scaled away in `down` and `wreck`; only what rides his death root is drawn there.
    He lies face down with his head toward +X, so living up is +X and living forward is down, and his right stays +Z."""
    length = corpse[:, 0].max() - corpse[:, 0].min()
    if not (length > 1.5 and corpse[:, 1].max() < 0.6):
        raise SystemExit(f"the radio man's corpse is not lying along X: {length:.2f} m long, {corpse[:, 1].max():.2f} m high")
    case = radio["set__charge"][0]
    feet = corpse[:, 0].min()
    band = corpse[(corpse[:, 0] > feet + case[:, 1].min()) & (corpse[:, 0] < feet + case[:, 1].max())]
    mid = float(band[band[:, 1] > np.median(band[:, 1]), 2].mean())
    under = band[np.abs(band[:, 2] - mid) < np.abs(case[:, 2]).max()]
    top = under[:, 1].max() - SET_SINK
    lay = np.array([[0.0, 1.0, 0.0], [-1.0, 0.0, 0.0], [0.0, 0.0, 1.0]])
    shift = np.array([feet, top + points["radio"]["backPlaneX"], mid])

    def laid(piece):
        pos, nrm, uv, idx = turned(piece, lay)
        return pos + shift, nrm, uv, idx

    gear.add("charge", laid(radio["set__charge"]), origin, slot)
    gear.add("metal", laid(radio["fittings__metal"]), origin, slot)
    foot, tip = (lay @ np.array(points["radio"][k]) + shift for k in ("socket", "tip"))
    reach = np.linalg.norm(tip - foot)
    drop = (WHIP_LAID_TIP_Y - foot[1]) / reach
    flat = np.sqrt(1.0 - drop * drop)
    yaw = np.radians(WHIP_LAID_YAW_DEG)
    flop = turn_between((tip - foot) / reach, np.array([flat * np.cos(yaw), drop, flat * np.sin(yaw)]))
    pos, nrm, uv, idx = laid(radio["whip__charge"])
    gear.add("charge", ((pos - foot) @ flop.T + foot, nrm @ flop.T, uv, idx), origin, slot)


def place_kit(g, parts):
    """The two kit joints and every piece on its joint -> {role: rows}."""
    j = g.j
    binos = read_part(parts, "binoculars")
    radio = read_part(parts, "radio")
    with open(os.path.join(parts, "points.json")) as fh:
        points = json.load(fh)
    names = [j["nodes"][k]["name"] for k in j["skins"][0]["joints"]]
    face = next(m for m in j["meshes"] if m["name"] == "face")["primitives"][0]["attributes"]
    skinned = g.acc(face["JOINTS_0"])[:, 0].astype(int)
    seen = g.acc(face["POSITION"]).astype(float)
    root = {}
    for man in MEN.values():
        # the parts are written in the team's frame (+X ahead of a man, +Z his right); the base's root BONE is turned half
        # round at rest, which the joints added below take up, so what must hold is that the man himself faces +X
        head = hb.world_matrix(j, hb.node_index(j, f"{man}_head"))[:3, 3]
        ahead = seen[skinned == names.index(f"{man}_head")][:, 0].mean() - head[0]
        if not ahead > 0.0:
            raise SystemExit(f"{man}: his face is {ahead:.3f} m ahead of his head joint, the parts' frames assume he faces +X")
        root[man] = hb.world_matrix(j, hb.node_index(j, f"{man}_root"))[:3, 3] * np.array([1.0, 0.0, 1.0])

    hung = root["obs_spot"] + np.array(BINOS_HUNG_AT)
    socket = root["obs_radio"] + np.array(points["radio"]["socket"])
    slot_binos = hb.add_joint(g, "obs_spot_binos", "obs_spot_spine", hung)
    slot_ant = hb.add_joint(g, "obs_radio_ant", "obs_radio_spine", socket)
    slot_spot = names.index("obs_spot_spine")
    slot_radio = names.index("obs_radio_spine")

    gear = hb.Gear()
    gear.add("charge", turned(binos["binos__charge"], BINOS_HUNG), hung, slot_binos)
    gear.add("charge", binos["strap__charge"], root["obs_spot"], slot_spot)
    for name in ("set__charge", "harness__charge", "handset__charge"):
        gear.add("charge", radio[name], root["obs_radio"], slot_radio)
    gear.add("metal", radio["fittings__metal"], root["obs_radio"], slot_radio)
    gear.add("charge", radio["whip__charge"], root["obs_radio"], slot_ant)

    slot_dead = names.index("obs_radio_death_root")
    uniform = next(m for m in j["meshes"] if m["name"] == "uniform")["primitives"][0]["attributes"]
    on_corpse = g.acc(uniform["JOINTS_0"])[:, 0].astype(int) == slot_dead
    corpse = g.acc(uniform["POSITION"]).astype(float)[on_corpse] - root["obs_radio"]
    lay_dead_set(gear, radio, points, corpse, root["obs_radio"], slot_dead)
    return gear.roles


def compose_atlas(body_jpeg, parts):
    body = Image.open(io.BytesIO(body_jpeg)).convert("RGB")
    tile = Image.open(os.path.join(parts, "kit.jpg")).convert("RGB")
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


def build(parts, out):
    g = militia.Glb(hb.base_bytes())
    j = g.j
    clips = sorted(a["name"] for a in j["animations"])
    if clips != CLIPS:
        raise SystemExit(f"the base's clips are {clips}")
    for node in j["nodes"]:
        head, _, tail = node.get("name", "").partition("_")
        if head in MEN:
            node["name"] = f"{MEN[head]}_{tail}"

    for mesh in j["meshes"]:
        a = mesh["primitives"][0]["attributes"]
        uv = g.acc(a["TEXCOORD_0"]).astype(float)
        uv[:, 0] *= BODY_W / ATLAS_W
        a["TEXCOORD_0"] = g.append(uv, 5126, "VEC2", 34962)

    roles = place_kit(g, parts)
    rig = next(n for n in j["nodes"] if n.get("name") == "rig")
    for role, rows in sorted(roles.items()):
        if any(n.get("name") == role and "mesh" in n for n in j["nodes"]):
            raise SystemExit(f"the base already draws a {role} mesh")
        attrs, idx = hb.gear_attributes(rows)
        prim = {"mode": 4, "material": 0}
        prim["attributes"], prim["indices"] = hb.write_prim(g, attrs, idx)
        j["meshes"].append({"name": role, "primitives": [prim]})
        j["nodes"].append({"name": role, "mesh": len(j["meshes"]) - 1, "skin": 0, "extras": {"rl_role": role}})
        rig["children"].append(len(j["nodes"]) - 1)
        log(f"{role}: {len(idx) // 3} kit triangles")

    jpeg = compose_atlas(g.image_bytes(0), parts)
    while len(g.bin) % 4:
        g.bin.append(0)
    j["bufferViews"].append({"buffer": 0, "byteOffset": len(g.bin), "byteLength": len(jpeg)})
    g.bin += jpeg
    j["images"][0]["bufferView"] = len(j["bufferViews"]) - 1

    g.write(out)
    total = sum(j["accessors"][m["primitives"][0]["indices"]]["count"] // 3 for m in j["meshes"])
    log(f"wrote {os.path.relpath(out, REPO)}: {os.path.getsize(out)} B, {total} triangles, {len(j['skins'][0]['joints'])} joints")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--parts", default=PARTS)
    ap.add_argument("--out", default=OUT)
    a = ap.parse_args(argv)
    if os.path.realpath(a.parts) != os.path.realpath(PARTS) and os.path.realpath(a.out) == os.path.realpath(OUT):
        raise SystemExit("other parts are for a picture: give --out outside art/meshes")
    build(a.parts, a.out)


if __name__ == "__main__":
    main()
