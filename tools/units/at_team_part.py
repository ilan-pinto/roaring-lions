"""at_team_part.py -- the recovered Spike's bake and surface, as a colour reference for the code-built Spike (GH-2955).

The plan (docs/superpowers/plans/2026-12-22-at-team-kit-plan.md, 5.1): the canister, the CLU and the tripod are rebuilt in
code and "coloured from the recovered Spike bake, at 0 credits". The recovered Spike is the 350-triangle Meshy launcher
that GH-1847 read back out of the shipped bytes; it lives on `at_fire_weapon` in the rigid file frozen as
`tools/src/fixtures/at_team_rigid_970bc8826.glb`, and its bake is the middle third of that file's 3072 x 1024 atlas.
This script reads the fixture's bytes (no Meshy call, no remesh needed) and writes:

  art/parts/at_team/spike.jpg       the Spike's third of the atlas, 1024 x 1024 -> 512 x 512 (the strip's height)
  art/parts/at_team/spike_ref.json  the old Spike's triangles in ITS OWN frame (origin its rear end on the bore, +x the
                                    bore, +z up), each corner's uv in spike.jpg, and the bake's tones (linear-light
                                    medians of the texels its faces cover: the olive, its shade, its darkest)

usage: blender -b --factory-startup --python-exit-code 1 -P tools/units/at_team_part.py
No mathutils.noise.
"""
import json
import os
import struct
import sys
import tempfile

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
FIXTURE = os.path.join(REPO, "tools", "src", "fixtures", "at_team_rigid_970bc8826.glb")
OUT_DIR = os.path.join(REPO, "art", "parts", "at_team")
#: The Spike's third of the 3072 x 1024 atlas (`mesh_spike_atlas.test.ts`: the figure, the Spike, the carbine).
THIRD = (1.0 / 3.0, 2.0 / 3.0)
BAKE_PX = 512
CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def log(msg):
    print(f"[at_team_part] {msg}", flush=True)


def main():
    data = open(FIXTURE, "rb").read()
    jl = struct.unpack_from("<I", data, 12)[0]
    js = json.loads(data[20:20 + jl])
    off = 20 + jl + 8

    def acc(i):
        a = js["accessors"][i]; v = js["bufferViews"][a["bufferView"]]
        dt = np.dtype(CT[a["componentType"]]); n = NC[a["type"]]
        start = off + v.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = v.get("byteStride", dt.itemsize * n)
        rows = np.frombuffer(data, np.uint8, count=stride * (a["count"] - 1) + dt.itemsize * n, offset=start)
        out = np.lib.stride_tricks.as_strided(rows, (a["count"], dt.itemsize * n), (stride, 1)).copy().view(dt).reshape(a["count"], n)
        if a.get("normalized"):
            out = out.astype(np.float64) / (255.0 if a["componentType"] == 5121 else 65535.0)
        return out

    skin = js["skins"][0]
    jn = [js["nodes"][i]["name"] for i in skin["joints"]]
    k = jn.index("at_fire_weapon")
    P, UV, F = [], [], []
    for mesh in js["meshes"]:
        for prim in mesh["primitives"]:
            at = prim["attributes"]
            if "TEXCOORD_0" not in at:
                continue
            p = acc(at["POSITION"]).astype(np.float64); uv = acc(at["TEXCOORD_0"]).astype(np.float64)
            j = acc(at["JOINTS_0"]); w = acc(at["WEIGHTS_0"]).astype(np.float64)
            own = (j[np.arange(len(j)), w.argmax(1)] == k)
            idx = acc(prim["indices"]).reshape(-1, 3)
            keep = own[idx].all(1)
            if not keep.any():
                continue
            base = len(P)
            remap = -np.ones(len(p), int); used = np.unique(idx[keep]); remap[used] = base + np.arange(len(used))
            P += p[used].tolist(); UV += uv[used].tolist(); F += remap[idx[keep]].tolist()
    P = np.array(P); UV = np.array(UV); F = np.array(F)
    if len(F) < 300:
        raise SystemExit(f"{len(F)} triangles on at_fire_weapon: not the recovered Spike")
    in_third = (UV[:, 0] >= THIRD[0] - 1e-6) & (UV[:, 0] <= THIRD[1] + 1e-6)
    # the two 12-triangle grip boxes and the CLU box of GH-1847 are pinned to texels of their own; what is left in the
    # Spike's third is the launcher
    log(f"{len(F)} triangles, {len(P)} vertices on at_fire_weapon; {int(in_third.sum())} vertices in the atlas's middle third")
    # the Spike's own frame: PCA's major axis (glTF metres, +Y up), pointing to +X (the muzzle), origin at its rear end
    c = P.mean(0); _u, _s, vt = np.linalg.svd(P - c, full_matrices=False)
    ax = vt[0] * (1.0 if vt[0][0] > 0 else -1.0)
    s = (P - c) @ ax
    rear = c + ax * s.min(); length = float(s.max() - s.min())
    up = np.array([0.0, 1.0, 0.0]); up = up - ax * (up @ ax); up /= np.linalg.norm(up)
    left = np.cross(up, ax)          # Blender's +Y (the figure's left): glTF -Z
    L = np.stack([(P - rear) @ ax, (P - rear) @ left, (P - rear) @ up], 1)
    r = np.hypot(L[:, 1], L[:, 2])
    log(f"bore {np.round(ax, 4)} (elevation {np.degrees(np.arcsin(ax[1])):.2f} deg), length {length:.4f} m, "
        f"radius median {np.median(r) * 1000:.1f} mm, p90 {np.percentile(r, 90) * 1000:.1f} mm")
    if abs(length - 1.20) > 0.01:
        raise SystemExit(f"the recovered Spike reads {length:.4f} m, not the sourced 1.20 +- 0.01")

    # ---- the bake's third, cropped
    im = js["images"][0]; bv = js["bufferViews"][im["bufferView"]]
    jpg = data[off + bv.get("byteOffset", 0): off + bv.get("byteOffset", 0) + bv["byteLength"]]
    with tempfile.TemporaryDirectory() as tmp:
        src = os.path.join(tmp, "atlas.jpg")
        open(src, "wb").write(jpg)
        img = bpy.data.images.load(src)
        W, H = img.size
        px = np.empty(W * H * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(H, W, 4)
    if (W, H) != (3072, 1024):
        raise SystemExit(f"the fixture's atlas is {W} x {H}, not 3072 x 1024")
    crop = px[:, W // 3: 2 * W // 3].copy()
    UVc = UV.copy(); UVc[:, 0] = (UV[:, 0] - THIRD[0]) * 3.0
    # tones: the texels under the launcher's faces (uv corners and centroids), sRGB-encoded as the file stores them
    tri_uv = UVc[F]
    ok = np.all((tri_uv[..., 0] >= -1e-6) & (tri_uv[..., 0] <= 1 + 1e-6), axis=1)
    samp = np.concatenate([tri_uv[ok].reshape(-1, 2), tri_uv[ok].mean(1)])
    # glTF uv: v down from the image's top; Blender's rows run from the bottom
    xs = np.clip((samp[:, 0] * 1024).astype(int), 0, 1023); ys = np.clip(((1.0 - samp[:, 1]) * 1024).astype(int), 0, 1023)
    tex = crop[ys, xs, :3].astype(np.float64)
    lum = tex @ np.array([0.2126, 0.7152, 0.0722])
    order = np.argsort(lum)

    def tone(q0, q1):
        sel = order[int(q0 * len(order)): max(int(q0 * len(order)) + 1, int(q1 * len(order)))]
        return [round(float(x), 4) for x in np.median(tex[sel], 0)]
    tones = {"olive": tone(0.40, 0.60), "shade": tone(0.15, 0.30), "dark": tone(0.0, 0.06), "light": tone(0.80, 0.95)}
    log(f"faces in the third {int(ok.sum())} of {len(F)}; mean sRGB {np.round(tex.mean(0) * 255, 1)}; tones " +
        ", ".join(f"{k} {np.round(np.array(v) * 255).astype(int).tolist()}" for k, v in tones.items()))
    os.makedirs(OUT_DIR, exist_ok=True)
    out = bpy.data.images.new("spike_bake", 1024, 1024, alpha=False)
    out.pixels.foreach_set(crop.ravel()); out.scale(BAKE_PX, BAKE_PX)
    out.filepath_raw = os.path.join(OUT_DIR, "spike.jpg"); out.file_format = "JPEG"
    bpy.context.scene.render.image_settings.quality = 92
    out.save()
    ref = dict(
        source="tools/src/fixtures/at_team_rigid_970bc8826.glb (at_fire_weapon, the atlas's middle third)",
        frame="origin the rear end on the bore; +x the bore (muzzle), +y the figure's left, +z up; metres",
        length=round(length, 5), radius_median=round(float(np.median(r)), 5),
        vertices=[[round(float(x), 5) for x in v] for v in L],
        uv=[[round(float(u), 6), round(float(1.0 - v), 6)] for u, v in UVc],     # Blender's v (up)
        triangles=[[int(i) for i in t] for t, good in zip(F, ok) if good],
        tones=tones,
    )
    with open(os.path.join(OUT_DIR, "spike_ref.json"), "w") as fh:
        json.dump(ref, fh, separators=(",", ":"))
    log(f"wrote art/parts/at_team/spike.jpg ({BAKE_PX} x {BAKE_PX}) and spike_ref.json ({len(ref['triangles'])} triangles)")


main()
