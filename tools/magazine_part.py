"""Which vertices of a rifle are its magazine (GH-3112). On its own because Blender's Python, which has numpy and no PIL, reads it too
(`inf_kit_standoff.py`), beside the glove check in `validate_mesh_assets.py`."""

#: GH-3112: the least corner-to-corner size of a magazine as a loose piece of the rifle's mesh (m). The shipped carbine's are
#: 0.21 to 0.24; the next loose piece, a side of the sight, is 0.11.
MAGAZINE_MIN_M = 0.15


def magazine_vertices(pos, faces):
    """The vertices of a rifle's MAGAZINE, as a set of indices, or None where there is none. It is found by its part: the
    faces that hang together by a shared corner are one piece, the biggest piece is the rifle, and the magazine is the one
    other piece of at least MAGAZINE_MIN_M corner to corner. Two of those are a rifle this cannot read, so also None."""
    up = {}

    def root(k):
        while up[k] != k:
            up[k] = up[up[k]]
            k = up[k]
        return k
    keys = [tuple(k) for k in (pos * 2e4).round().astype(int).tolist()]
    for f in faces.tolist():
        a, b, c = (keys[i] for i in f)
        for k in (a, b, c):
            up.setdefault(k, k)
        up[root(b)] = root(a)
        up[root(c)] = root(a)
    pieces = {}
    for f in faces.tolist():
        pieces.setdefault(root(keys[f[0]]), []).append(f)
    loose = sorted(pieces.values(), key=len)[:-1]

    def size(piece):
        p = pos[sorted({i for f in piece for i in f})]
        return float(((p.max(0) - p.min(0)) ** 2).sum() ** 0.5)
    found = [p for p in loose if size(p) >= MAGAZINE_MIN_M]
    return {i for f in found[0] for i in f} if len(found) == 1 else None
