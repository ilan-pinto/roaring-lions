"""Placed-decor triangle census for the rain maps (GH-871), against the 0.9 M ceiling (spec 3, decision 11).

    python3 tools/terrain/wetland_census.py --dump window.json     # the census of a dumped map
    python3 tools/terrain/wetland_census.py --tris                 # triangles a variant, as JSON

`window.json` is written by tools/src/wetland_p3_dump.test.ts (its `variantCounts` is the whole map).
Which file a family draws is read from `DECOR_MESHES` in packages/app/src/mesh-catalogue.ts, so a
swapped tree (GH-3059) needs no edit here. The reeds and the wet grass are counted from their builders
and everything else from the SOURCE GLB in art/meshes; tools/src/wetland-census.test.ts counts the
SHIPPED GLB in assets/meshes and holds the two readings equal, variant by variant.
"""
import argparse
import json
import os
import re
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)

CATALOGUE = os.path.join(REPO, "packages", "app", "src", "mesh-catalogue.ts")
FAMILIES = ("reed", "wet_grass", "oak", "willow", "shrub", "rock", "boulder", "slab")
CAPS = {"oak": 2500, "willow": 2500, "shrub": 600}
CEILING = 900_000


def drawn_files():
    """family -> its files, as `DECOR_MESHES` names them."""
    src = open(CATALOGUE, encoding="utf-8").read()
    body = re.search(r"export const DECOR_MESHES\b.*?= \{\n(.*?)\n\};", src, re.S)
    if body is None:
        raise SystemExit(f"no DECOR_MESHES in {CATALOGUE}")
    rows = re.findall(r"^  (\w+): \[(.*?)\]", body.group(1), re.S | re.M)
    files = {fam: re.findall(r"'([^']+\.glb)'", row) for fam, row in rows}
    missing = [f for f in FAMILIES if not files.get(f)]
    if missing:
        raise SystemExit(f"mesh-catalogue.ts names no file for: {', '.join(missing)}")
    return files


def glb_tris(path):
    b = open(path, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20 : 20 + n])
    return sum(j["accessors"][p["indices"]]["count"] // 3 for m in j["meshes"] for p in m["primitives"])


def tris(family, variant):
    import build_reeds, build_wet_grass

    if family == "reed":
        f, t = build_reeds.build(variant)
        return f.count + t.count
    if family == "wet_grass":
        f, t = build_wet_grass.build(variant)
        return f.count + t.count
    return glb_tris(os.path.join(REPO, "art", "meshes", drawn_files()[family][variant]))


def census(variant_counts, art):
    """art = 'drawn' (the files the catalogue names) or 'caps' (the same, with the trees at their caps)."""
    rows = {}
    for key, n in variant_counts.items():
        fam, v = key.rsplit("_", 1)
        t = CAPS[fam] if art == "caps" and fam in CAPS else tris(fam, int(v))
        rows.setdefault(fam, [0, 0])
        rows[fam][0] += n
        rows[fam][1] += n * t
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dump")
    ap.add_argument("--tris", action="store_true", help="print the triangles of every variant as JSON and stop")
    ap.add_argument("--json", default=None)
    a = ap.parse_args()
    if a.tris:
        files = drawn_files()
        print(json.dumps({f"{fam}_{v}": tris(fam, v) for fam in FAMILIES for v in range(len(files[fam]))}))
        return
    if a.dump is None:
        ap.error("--dump or --tris is required")
    vc = json.load(open(a.dump))["variantCounts"]
    out = {}
    for art in ("drawn", "caps"):
        rows = census(vc, art)
        total = sum(t for _, t in rows.values())
        out[art] = dict(rows=rows, total=total, ceiling=CEILING, share_of_ceiling=total / CEILING)
        print(f"{art}: {total:,} triangles ({total / CEILING * 100:.0f}% of the 0.9 M ceiling)")
        for fam, (n, t) in sorted(rows.items(), key=lambda kv: -kv[1][1]):
            print(f"   {fam:10s} {n:5d} placements  {t:9,d} tris")
    if a.json:
        json.dump(out, open(a.json, "w"), indent=2)


if __name__ == "__main__":
    main()
