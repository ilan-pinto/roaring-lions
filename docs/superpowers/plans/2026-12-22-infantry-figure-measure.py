#!/usr/bin/env python3
"""Measure a shipped rigged infantry GLB headlessly (numpy + PIL only; no Blender, no render, nothing written).

Used by the three GH-826 art plans of 22 Dec 2026 (GH-3020 Mortar Team, GH-3017 Recon Team, GH-3018 Sniper Team) so a
reviewer can measure the same figures again:

    python3 docs/superpowers/plans/2026-12-22-infantry-figure-measure.py art/meshes/mortar_team.glb [--pose=move|idle|bind] [--extents] [--clips]

Prints, for the file: size, texture, meshes (triangles, vertices, skin influences), the men (one per `*_root` joint
that skins at least one vertex; their standing height at the `idle` clip's first key), each man's weapon length (the
principal axis of the `weapon` mesh's vertices belonging to him), the clips (name, duration), and with `--clips` the
lowest point of every man's body and weapon in every clip, over every keyframe time and midpoint (mm; negative is
under the ground y = 0). Skinning is linear blend over the glTF's own TRS tracks, evaluated here; a joint whose scale
is zero hides its vertices (the death clips do that), and a vertex whose summed weight on hidden joints is above 0.5
is dropped, as the renderer's hidden twin does.
"""
import json
import struct
import sys
from collections import defaultdict

import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


class Glb:
    def __init__(self, path):
        d = open(path, 'rb').read()
        self.size = len(d)
        off, self.bin = 12, b''
        while off < len(d):
            ln, ty = struct.unpack('<II', d[off:off + 8])
            body = d[off + 8:off + 8 + ln]
            if ty == 0x4E4F534A:
                self.j = json.loads(body)
            elif ty == 0x004E4942:
                self.bin = body
            off += 8 + ln
        j = self.j
        self.nodes = j['nodes']
        self.parent = {}
        for i, n in enumerate(self.nodes):
            for c in n.get('children', []):
                self.parent[c] = i

    def acc(self, i):
        a = self.j['accessors'][i]
        bv = self.j['bufferViews'][a['bufferView']]
        n, dt = NC[a['type']], CT[a['componentType']]
        stride = bv.get('byteStride') or n * np.dtype(dt).itemsize
        base = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        cnt = a['count']
        if stride == n * np.dtype(dt).itemsize:
            arr = np.frombuffer(self.bin, dtype=dt, count=cnt * n, offset=base).reshape(cnt, n)
        else:
            arr = np.stack([np.frombuffer(self.bin, dtype=dt, count=n, offset=base + k * stride) for k in range(cnt)])
        if a.get('normalized'):
            arr = arr.astype(np.float32) / np.iinfo(dt).max
        return arr.astype(np.float64) if arr.dtype.kind == 'f' else arr

    def local(self, i, tr=None):
        n = self.nodes[i]
        t = np.array(n.get('translation', [0, 0, 0]), float)
        r = np.array(n.get('rotation', [0, 0, 0, 1]), float)
        s = np.array(n.get('scale', [1, 1, 1]), float)
        if 'matrix' in n and tr is None:
            return np.array(n['matrix'], float).reshape(4, 4).T
        if tr:
            t, r, s = tr.get(i, (t, r, s))
        return trs(t, r, s)

    def world(self, tracks=None):
        cache = {}

        def w(i):
            if i in cache:
                return cache[i]
            m = self.local(i, tracks)
            p = self.parent.get(i)
            cache[i] = m if p is None else w(p) @ m
            return cache[i]
        return w


def trs(t, r, s):
    x, y, z, w = r / (np.linalg.norm(r) or 1)
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    m = np.eye(4)
    m[:3, :3] = R * s
    m[:3, 3] = t
    return m


def slerp(a, b, u):
    d = float(np.dot(a, b))
    if d < 0:
        b, d = -b, -d
    if d > 0.9995:
        q = a + u * (b - a)
        return q / np.linalg.norm(q)
    th = np.arccos(d)
    return (np.sin((1 - u) * th) * a + np.sin(u * th) * b) / np.sin(th)


def sample(g, anim, t):
    """node -> (t, r, s) at time t."""
    out = {}
    for ch in anim['channels']:
        tgt = ch['target']
        node = tgt.get('node')
        if node is None:
            continue
        sm = anim['samplers'][ch['sampler']]
        ts, vs = g.acc(sm['input'])[:, 0], g.acc(sm['output'])
        base = out.setdefault(node, [np.array(g.nodes[node].get('translation', [0, 0, 0]), float),
                                     np.array(g.nodes[node].get('rotation', [0, 0, 0, 1]), float),
                                     np.array(g.nodes[node].get('scale', [1, 1, 1]), float)])
        k = {'translation': 0, 'rotation': 1, 'scale': 2}[tgt['path']]
        if t <= ts[0]:
            v = vs[0]
        elif t >= ts[-1]:
            v = vs[-1]
        else:
            i = int(np.searchsorted(ts, t) - 1)
            u = (t - ts[i]) / (ts[i + 1] - ts[i]) if sm.get('interpolation', 'LINEAR') != 'STEP' else 0.0
            v = slerp(vs[i], vs[i + 1], u) if k == 1 else vs[i] + u * (vs[i + 1] - vs[i])
        base[k] = v
    return {n: tuple(v) for n, v in out.items()}


def times_of(g, anim):
    ts = set()
    for sm in anim['samplers']:
        ts.update(np.round(g.acc(sm['input'])[:, 0], 6).tolist())
    ts = sorted(ts)
    mids = [(a + b) / 2 for a, b in zip(ts, ts[1:])]
    return sorted(set(ts + mids))


def main():
    path = sys.argv[1]
    clips = '--clips' in sys.argv
    g = Glb(path)
    j = g.j
    print(f'file {path}: {g.size} B')
    for im in j.get('images', []):
        bv = j['bufferViews'][im['bufferView']]
        raw = g.bin[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]
        try:
            from io import BytesIO

            from PIL import Image
            w, h = Image.open(BytesIO(raw)).size
            print(f'texture {im.get("name")}: {w} x {h}, {len(raw)} B jpeg, {w * h * 4 * 4 / 3 / 1048576:.2f} MiB with mips')
        except Exception as e:  # pragma: no cover
            print('texture', im.get('name'), len(raw), 'B', e)
    skin = j['skins'][0]
    joints = skin['joints']
    jidx = {n: k for k, n in enumerate(joints)}
    ibm = g.acc(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
    print(f'skin: {len(joints)} joints')
    name = lambda i: g.nodes[i].get('name', str(i))
    roots = [n for n in joints if name(n).endswith('_root') and 'death' not in name(n)]
    print('man roots:', [name(r) for r in roots])

    def man_of(node):
        while node is not None:
            if 'death' in name(node):
                return -2
            if node in roots:
                return node
            node = g.parent.get(node)
        return None
    # meshes
    meshes = []  # (node index, mesh name, primitive data)
    for ni, n in enumerate(g.nodes):
        if 'mesh' in n:
            m = j['meshes'][n['mesh']]
            for p in m['primitives']:
                a = p['attributes']
                pos = g.acc(a['POSITION'])
                idx = g.acc(p['indices']).reshape(-1) if 'indices' in p else np.arange(len(pos))
                jj = g.acc(a['JOINTS_0']).astype(int) if 'JOINTS_0' in a else None
                ww = g.acc(a['WEIGHTS_0']) if 'WEIGHTS_0' in a else None
                meshes.append(dict(node=ni, name=n.get('name', m.get('name')), pos=pos, tri=idx.reshape(-1, 3), j=jj, w=ww))
    print('meshes:')
    tot = 0
    for m in meshes:
        tot += len(m['tri'])
        extra = ''
        if m['w'] is not None:
            inf = (m['w'] > 1e-4).sum(axis=1)
            extra = f', influences max {inf.max()} (>1: {(inf > 1).sum()} verts)'
        print(f'  {m["name"]}: {len(m["tri"])} tris, {len(m["pos"])} verts{extra}')
    print(f'total {tot} triangles')
    anims = {a['name']: a for a in j['animations']}
    print('clips:', ', '.join(f'{k} {max(g.acc(s["input"])[:, 0].max() for s in a["samplers"]):.3f}s' for k, a in anims.items()))
    # vertex -> man (dominant joint's root)
    for m in meshes:
        if m['j'] is None:
            m['man'] = np.full(len(m['pos']), -1)
            continue
        dom = m['j'][np.arange(len(m['j'])), m['w'].argmax(axis=1)]
        m['dom'] = np.array([name(joints[d]) for d in dom])
        m['man'] = np.array([(lambda r: -1 if r is None else r)(man_of(joints[d])) for d in dom])

    def skinned(m, tracks):
        w = g.world(tracks)
        mw = w(m['node'])
        inv = np.linalg.inv(mw)
        mats = np.stack([inv @ w(joints[k]) @ ibm[k] for k in range(len(joints))])
        P = np.c_[m['pos'], np.ones(len(m['pos']))]
        out = np.zeros((len(P), 3))
        for c in range(4):
            out += m['w'][:, c:c + 1] * np.einsum('nij,nj->ni', mats[m['j'][:, c]], P)[:, :3]
        # scale-hidden joints
        hid = np.array([abs(np.linalg.det(w(joints[k])[:3, :3])) < 1e-9 for k in range(len(joints))])
        hidden = (m['w'] * hid[m['j']]).sum(axis=1) > 0.5
        # world position
        outw = (mw @ np.c_[out, np.ones(len(out))].T).T[:, :3]
        return outw, hidden

    pose = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--pose=')), 'idle')
    idle = anims.get(pose)
    tr0 = sample(g, idle, 0.0) if idle else {}  # --pose=bind: no clip, the rest pose of the file
    print(f'men at {pose} t=0 (height = top of the body meshes, the weapon excluded, of that man; weapon length = principal axis of the vertices on his own `<prefix>_weapon` bone):')
    ext = {}
    for r in roots:
        ys, wl = [], None
        for m in meshes:
            if m['j'] is None:
                continue
            pos, hid = skinned(m, tr0)
            sel = (m['man'] == r) & ~hid
            if sel.any():
                ys.append((m['name'], pos[sel, 1].min(), pos[sel, 1].max(), int(sel.sum())))
                ext.setdefault(r, []).append((m['name'], pos[sel].min(axis=0), pos[sel].max(axis=0)))
                if (m['name'] or '').startswith('weapon'):
                    pre = name(r)[:-len('_root')]
                    own = sel & (m['dom'] == f'{pre}_weapon')  # the carbine on its own weapon bone (not the carried tube, bag or rounds)
                    if own.sum() < 20:
                        own = sel
                    p = pos[own] - pos[own].mean(axis=0)
                    ev, evec = np.linalg.eigh(np.cov(p.T))
                    ax = evec[:, -1]
                    pr = p @ ax
                    wl = pr.max() - pr.min()
        if not ys:
            print(f'  {name(r)}: no living vertices')
            continue
        top = max(y[2] for y in ys if y[0] != 'weapon')
        print(f'  {name(r)}: height {top:.4f} m; parts ' + '; '.join(f'{a} y {lo:.3f}..{hi:.3f} ({c})' for a, lo, hi, c in ys) + (f'; weapon length {wl:.3f} m' if wl else ''))
    if '--extents' in sys.argv:
        print(f'extents at {pose} t=0 (world x, y, z min..max per role mesh, metres; a prone man is long in x or z, not tall in y):')
        for r in roots:
            if not ext.get(r):
                continue
            allmin = np.min([e[1] for e in ext.get(r, [])], axis=0)
            allmax = np.max([e[2] for e in ext.get(r, [])], axis=0)
            print(f'  {name(r)}: all roles x {allmin[0]:.3f}..{allmax[0]:.3f} y {allmin[1]:.3f}..{allmax[1]:.3f} z {allmin[2]:.3f}..{allmax[2]:.3f}')
            for nm, lo, hi in ext.get(r, []):
                print(f'    {nm}: x {lo[0]:.3f}..{hi[0]:.3f} y {lo[1]:.3f}..{hi[1]:.3f} z {lo[2]:.3f}..{hi[2]:.3f}')
        # a death-root twin (a corpse, or sniper_team's prone body) is its own figure: read it by the bone that owns it
        for r in roots:
            pre = name(r)[:-len('_root')]
            twin = f'{pre}_death_root'
            rows = []
            for m in meshes:
                if m['j'] is None or 'dom' not in m:
                    continue
                pos, hid = skinned(m, tr0)
                sel = (m['dom'] == twin) & ~hid
                if sel.any():
                    rows.append((m['name'], pos[sel].min(axis=0), pos[sel].max(axis=0), int(sel.sum())))
            if rows:
                lo = np.min([x[1] for x in rows], axis=0)
                hi = np.max([x[2] for x in rows], axis=0)
                print(f'  {twin} (twin, drawn): x {lo[0]:.3f}..{hi[0]:.3f} y {lo[1]:.3f}..{hi[1]:.3f} z {lo[2]:.3f}..{hi[2]:.3f}')
                for nm, l, h, c in rows:
                    print(f'    {nm} ({c} vertices): x {l[0]:.3f}..{h[0]:.3f} y {l[1]:.3f}..{h[1]:.3f} z {l[2]:.3f}..{h[2]:.3f}')
    # triangles per man per mesh
    cnt = defaultdict(int)
    for m in meshes:
        if m['j'] is None:
            continue
        man = m['man']
        for t in m['tri']:
            k = np.bincount(man[t] + 2, minlength=1).argmax() - 2
            cnt[(m['name'], int(k))] += 1
    print('triangles by (mesh, man root node; -1 prop/none, -2 death_root):')
    for (nm, k), c in sorted(cnt.items(), key=lambda x: (x[0][1], x[0][0])):
        print(f'  {nm:12s} {name(k) if k >= 0 else k}: {c}')
    if clips:
        print('lowest point per man and role, mm (negative: under the ground), over every key and midpoint:')
        for cn, an in anims.items():
            row = {}
            for t in times_of(g, an):
                tr = sample(g, an, t)
                for m in meshes:
                    if m['j'] is None:
                        continue
                    pos, hid = skinned(m, tr)
                    for r in roots + [-1, -2]:
                        sel = (m['man'] == r) & ~hid
                        if sel.any():
                            key = f'{name(r) if r >= 0 else r} {m["name"]}'
                            row[key] = min(row.get(key, 9e9), pos[sel, 1].min() * 1000)
            bad = {k: round(v, 1) for k, v in row.items() if v < -0.5}
            print(f'  {cn}: ' + (', '.join(f'{k} {v}' for k, v in sorted(bad.items())) if bad else 'none under'))


if __name__ == '__main__':
    main()
