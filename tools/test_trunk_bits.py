#!/usr/bin/env python3
"""Which pieces on a man's trunk are no part of him (GH-3177). Plain python3, no bpy; wired into `pnpm validate:meshes`.

    python3 tools/test_trunk_bits.py

The Rifle Squad's kit is fitted to the file from BEFORE `rest:meshes`, where each man's magazine and a side of his sight
still hang on his spine (GH-3112). `magazine_part.trunk_bits` is what keeps the fitter from measuring them as his belly.
Built here: one man of small pieces, each a different reason to be kept or left out.
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from magazine_part import BIT_FACES, trunk_bits  # noqa: E402


def strip(n, at, bone):
    """`n` triangles in a row from `at`: one piece, every corner on `bone`."""
    pos = [(at + 0.01 * (i // 2), 0.01 * (i % 2), 0.0) for i in range(n + 2)]
    return pos, [(i, i + 1, i + 2) for i in range(n)], [bone] * (n + 2)


def man(*pieces):
    pos, faces, bone, spans = [], [], [], []
    for p, f, b in pieces:
        k = len(pos)
        spans.append(range(len(faces), len(faces) + len(f)))
        pos += p
        faces += [tuple(i + k for i in t) for t in f]
        bone += b
    return np.array(pos), np.array(faces), bone, spans


def main():
    bad = []

    def expect(name, got, want):
        ok = got == want
        print(("ok   " if ok else "FAIL ") + name + ("" if ok else f" -- got {len(got)} faces, wanted {len(want)}"))
        if not ok:
            bad.append(name)

    body = strip(BIT_FACES + 1, 0.0, "f0_spine")          # one face over a bit: he himself
    mag = strip(102, 10.0, "f0_spine")                    # the magazine at his belly
    scrap = strip(3, 20.0, "f0_pelvis")                   # a scrap on his hips
    pouch = strip(96, 30.0, "f0_spine")                   # the pouch on his back, which he does wear
    sleeve = strip(5, 40.0, "f0_upperarm_L")              # a loose piece on his arm: not his trunk
    both = ([(50.0, 0, 0), (50.01, 0, 0), (50.0, 0.01, 0)], [(0, 1, 2)], ["f0_spine", "f0_spine", "f0_forearm_R"])  # one corner off the trunk
    pos, faces, bone, spans = man(body, mag, scrap, pouch, sleeve, both)
    got = trunk_bits(pos, faces, bone)
    expect("the magazine and the scrap are left out, and nothing else", got, sorted([*spans[1], *spans[2]]))

    # a seam's split corners (two vertices on one spot) still join: two halves of one big piece are not two bits
    half = strip(BIT_FACES - 10, 0.0, "f0_spine")
    other = strip(40, 0.0 + 0.01 * ((BIT_FACES - 10) // 2), "f0_spine")
    pos, faces, bone, _ = man(half, other)
    expect("pieces that touch at a split corner are one piece", trunk_bits(pos, faces, bone), [])

    print("2 checks: " + ("FAIL" if bad else "ok"))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
