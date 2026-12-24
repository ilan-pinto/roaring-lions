"""from_blend_proof.py -- GH-2955 step 1: can a man saved in inf_squad.blend stand in for the Meshy source?

Cuts f1 (the pilot body at scale 1) out of the .blend by his vertex groups, scales him to f0 with the skinned
importer's OWN functions (`_figure_shell`, `_scale_joints`, `_bone_table`), and measures the result against the .blend's
own f0. Bar (plan 3.1): >= 99 % of vertices within 2 mm of f0's surface AND every joint within 2 mm.
The attempt is the importer's inf_squad path (that row has no `head_keeps_width`); the head-kept scaling is printed
beside it as information. Reads the .blend; saves only under --out.
"Vertices" are drawn ones: the .blend's role objects keep vertices on no face (1,062 on f1), which have no surface.

usage: blender -b <abs>/art/src/units/inf_squad.blend --python-exit-code 1 --python tools/units/from_blend_proof.py --
       [--out DIR] [--sz Z --sxy XY]   (--sz/--sxy override f0's row: the check's falsification)
"""
import json
import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
opt = dict(zip(argv[::2], argv[1::2]))
if len(argv) % 2 or set(argv[::2]) - {"--out", "--sz", "--sxy"}:
    raise SystemExit(f"unknown arguments {argv}: a falsification that is silently ignored passes")
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(REPO, "tools", "units"))
sys.path.insert(0, os.path.join(REPO, "tools"))
import import_meshy_skinned_team as imp  # noqa: E402
import rig  # noqa: E402

BAR_M, BAR_SHARE = 0.002, 0.99
slots = {f["prefix"]: (f["x"], f["y"]) for f in rig.TEAM_FIGURES["inf_squad"]}
sz, sxy = imp.SOURCES["inf_squad"]["bodies"]["f0"]
sz, sxy = float(opt.get("--sz", sz)), float(opt.get("--sxy", sxy))
arm = bpy.data.objects["rig"]
meshes = sorted((o for o in bpy.data.objects if o.type == "MESH"), key=lambda o: o.name)


def figure(ob):
    """(rest coords, per-vertex prefix, polygons) of one role mesh; a vertex on two men is refused."""
    names = [g.name for g in ob.vertex_groups]
    co = np.array([v.co[:] for v in ob.data.vertices])
    who = []
    for v in ob.data.vertices:
        ps = {names[g.group].split("_")[0] for g in v.groups if g.weight > 1e-4}
        if len(ps) != 1:
            raise SystemExit(f"{ob.name} vertex {v.index}: weighted to {sorted(ps)}")
        who.append(ps.pop())
    polys = [tuple(p.vertices) for p in ob.data.polygons]
    # drawn vertices only: a role object keeps vertices no face uses (split_roles' leftovers); they are no part of the mesh
    used = np.zeros(len(co), bool)
    used[[i for p in polys for i in p]] = True
    who = np.array(who)
    return co, np.where(used, who, "loose"), polys


def cut(ob, prefix):
    """A new mesh of one man's vertices and faces, moved back off his slot to the body's own frame."""
    co, who, polys = figure(ob)
    keep = np.nonzero(who == prefix)[0]
    new = {int(o): i for i, o in enumerate(keep)}
    faces = [[new[i] for i in p] for p in polys if all(i in new for i in p)]
    lost = sum(1 for p in polys if any(i in new for i in p) and not all(i in new for i in p))
    if lost:
        raise SystemExit(f"{ob.name}: {lost} faces straddle two men")
    me = bpy.data.meshes.new(f"{prefix}_{ob.name}")
    me.from_pydata((co[keep] - np.array([*slots[prefix], 0.0])).tolist(), [], faces)
    out = bpy.data.objects.new(me.name, me)
    bpy.context.collection.objects.link(out)
    return out


def tris(co, polys):
    return BVHTree.FromPolygons([Vector(v) for v in co], polys)


def dists(points, bvh):
    return np.array([bvh.find_nearest(Vector(p))[3] for p in points])


def stats(d):
    return (f"n {len(d)}  within 2 mm {100 * np.mean(d <= BAR_M):.3f} %  p50 {np.median(d) * 1000:.3f}  "
            f"p99 {np.percentile(d, 99) * 1000:.3f}  max {d.max() * 1000:.3f} mm")


# ---- the target: the .blend's own f0, untouched
target = {}
for ob in meshes:
    co, who, polys = figure(ob)
    idx = np.nonzero(who == "f0")[0]
    new = {int(o): i for i, o in enumerate(idx)}
    target[ob.name] = (co[idx], [[new[i] for i in p] for p in polys if all(i in new for i in p)])


def merged(d):
    V, F, n = [], [], 0
    for co, polys in d.values():
        V += co.tolist()
        F += [[i + n for i in p] for p in polys]
        n += len(co)
    return np.array(V), F


tV, tF = merged(target)
for ob in meshes:
    co, who, _p = figure(ob)
    print(f"{ob.name:8s} drawn/loose: f0 {int((who == 'f0').sum())}, f1 {int((who == 'f1').sum())}, loose (all men) {int((who == 'loose').sum())}")
tbvh = tris(tV, tF)

# ---- the reconstruction, by the importer's own shell function
srcs = {ob.name: cut(ob, "f1") for ob in meshes}
dx, dy = slots["f0"]
B = arm.data.bones
h = lambda n: np.array(B[n].head_local[:])  # noqa: E731
t = lambda n: np.array(B[n].tail_local[:])  # noqa: E731
o1 = np.array([*slots["f1"], 0.0])
head_frame = ((tuple((h("f1_neck") - o1)[:2]), h("f1_neck")[2] - 0.03, h("f1_head")[2]))


def build(head, tag):
    out = {}
    for name, src in srcs.items():
        ob, co = imp._figure_shell(src, f"{tag}_{name}", sz, sxy, dx, dy, head)
        out[name] = (co, [tuple(p.vertices) for p in ob.data.polygons])
    return out


def report(rec, label):
    rV, rF = merged(rec)
    d = dists(rV, tbvh)
    back = dists(tV, tris(rV, rF))
    print(f"[{label}] rec -> f0 surface : {stats(d)}")
    print(f"[{label}] f0 -> rec surface : {stats(back)}")
    for name, (co, _p) in rec.items():
        print(f"[{label}]   {name:8s} vs f0 {name:8s}: {stats(dists(co, tris(*target[name])))}  (f0 has {len(target[name][0])} v)")
    return d, rV, rF


# ---- the joints: J read back off f1's bones, scaled by `_scale_joints`, tabled by `_bone_table`
J = dict(S=t("f1_head")[2], crotch=h("f1_thigh_L")[2], belt=t("f1_pelvis")[2], knee=h("f1_shin_L")[2],
         ankle=t("f1_shin_L")[2], chin=h("f1_head")[2], neck=h("f1_neck")[2], rim=h("f1_head")[2],
         head_xy=(h("f1_head") - o1)[:2], leg={}, ankle_xy={}, fist={}, shoulder={}, elbow={}, wrist={},
         gun=dict(butt=np.array([0.0, 0, 0]), muzzle=np.array([1.0, 0, 0])))
for side, r in imp.RIG_SIDE.items():
    J["leg"][side] = (h(f"f1_thigh_{r}") - o1)[:2]
    J["ankle_xy"][side] = (t(f"f1_shin_{r}") - o1)[:2]
    J["shoulder"][side] = h(f"f1_upperarm_{r}") - o1
    J["elbow"][side] = h(f"f1_forearm_{r}") - o1
    J["wrist"][side] = h(f"f1_hand_{r}") - o1
    J["fist"][side] = t(f"f1_hand_{r}") - o1     # only its direction from the wrist is used


def joint_errors(table, prefix):
    rows = []
    for name, _parent, head, tail in table:
        b = B[name.replace(table[0][0].split("_")[0], prefix, 1)]
        rows.append((np.linalg.norm(np.array(head) - b.head_local) * 1000,
                     np.linalg.norm(np.array(tail) - b.tail_local) * 1000, b.name))
    return rows


# the table rebuilt at scale 1 must give f1's own bones back, or the read-back of J is wrong
self_err = joint_errors(imp._bone_table("f1", imp._scale_joints(J, 1.0, 1.0), *slots["f1"]), "f1")
print(f"read-back control: f1's {len(self_err)} bones rebuilt at scale 1, worst head {max(r[0] for r in self_err):.4f} "
      f"tail {max(r[1] for r in self_err):.4f} mm")
rows = joint_errors(imp._bone_table("f0", imp._scale_joints(J, sz, sxy), dx, dy), "f0")
rows.sort(reverse=True)
print(f"joints: {len(rows)} bones, worst head {max(r[0] for r in rows):.3f} mm, worst tail {max(r[1] for r in rows):.3f} mm")
for r in rows[:5]:
    print(f"  {r[2]:16s} head {r[0]:.3f}  tail {r[1]:.3f} mm")

rec = build(None, "rec")
d, rV, rF = report(rec, "attempt: importer's inf_squad path")
report(build(head_frame, "kept"), "information: head keeps width")

# where the misses are
bad = np.nonzero(d > BAR_M)[0]
if len(bad):
    z = rV[bad][:, 2]
    names = [g for g in ("f0_head", "f0_hand_L", "f0_hand_R", "f0_spine", "f0_pelvis", "f0_shin_L", "f0_shin_R")]
    heads = np.array([B[n].head_local[:] for n in names])
    near = np.argmin(np.linalg.norm(rV[bad][:, None, :] - heads[None], axis=2), axis=1)
    print(f"misses: {len(bad)}; height p5/p50/p95 {np.percentile(z, 5):.3f}/{np.median(z):.3f}/{np.percentile(z, 95):.3f} m; "
          "nearest joint: " + ", ".join(f"{n} {int((near == i).sum())}" for i, n in enumerate(names)))

share = float(np.mean(d <= BAR_M))
worst = max(max(r[0], r[1]) for r in rows)
verdict = share >= BAR_SHARE and worst <= BAR_M * 1000
print(f"VERDICT {'PASS' if verdict else 'FAIL'}: {100 * share:.3f} % within 2 mm (>= 99), worst joint {worst:.3f} mm (<= 2)")
if "--out" in opt:
    np.savez(os.path.join(opt["--out"], "rec.npz"), rV=rV, rF=np.array(rF), tV=tV, tF=np.array(tF), d=d)
if not verdict:
    sys.exit(1)
