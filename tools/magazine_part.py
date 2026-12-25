"""Which vertices of a rifle are its magazine (GH-3112). On its own because Blender's Python, which has numpy and no PIL, reads it too
(`inf_kit_standoff.py`), beside the glove check in `validate_mesh_assets.py`."""

#: GH-3112: the least corner-to-corner size of a magazine as a loose piece of the rifle's mesh (m). The shipped carbine's are
#: 0.21 to 0.24; the next loose piece, a side of the sight, is 0.11.
MAGAZINE_MIN_M = 0.15
#: GH-3177: what `rest:meshes` takes off a man's trunk (`motion/torn-cloth.ts`, `scrapFaces`: the same three numbers, said
#: again for Blender): a piece of at most this many faces, every corner on his trunk, but the pouch on his back.
BIT_FACES = 130
WORN_FACES = (96,)
TRUNK = ("_spine", "_pelvis", "_shreds")


def _pieces(pos, faces):
    """`faces` (m,3) sorted into the pieces that hang together: corners that stand on one spot are one corner."""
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
    for n, f in enumerate(faces.tolist()):
        pieces.setdefault(root(keys[f[0]]), []).append(n)
    return list(pieces.values())


def trunk_bits(pos, faces, bone):
    """The faces of ONE man's body that are no part of him, as sorted indices into `faces`: his magazine and a side of his
    sight, still on his spine before `rest:meshes` gives them to the rifle, and the scraps it takes off. `pos` is (n,3) at
    rest, `faces` (m,3), `bone` the n names of each vertex's heaviest bone."""
    return sorted(n for piece in _pieces(pos, faces)
                  if len(piece) <= BIT_FACES and len(piece) not in WORN_FACES
                  and all(bone[i].endswith(TRUNK) for n_ in piece for i in faces[n_])
                  for n in piece)


def magazine_vertices(pos, faces):
    """The vertices of a rifle's MAGAZINE, as a set of indices, or None where there is none. It is found by its part: the
    faces that hang together by a shared corner are one piece, the biggest piece is the rifle, and the magazine is the one
    other piece of at least MAGAZINE_MIN_M corner to corner. Two of those are a rifle this cannot read, so also None."""
    loose = sorted(_pieces(pos, faces), key=len)[:-1]

    def size(piece):
        p = pos[sorted({i for n in piece for i in faces[n]})]
        return float(((p.max(0) - p.min(0)) ** 2).sum() ** 0.5)
    found = [p for p in loose if size(p) >= MAGAZINE_MIN_M]
    return {int(i) for n in found[0] for i in faces[n]} if len(found) == 1 else None
