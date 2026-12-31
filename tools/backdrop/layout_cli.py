"""`pnpm backdrop:layout`: the explicit piece list of a map's `backdrop` block (GH-161, GH-1402 S1).

Kit-spec section 2: the runtime never seeds a placement. This tool runs the slot grammar of `layout.py` for a map and
prints (or, with `--write`, commits into `data/maps/<id>.json`) the `backdrop` block: `valley`, `crest`, `seed`, `kit`
and `pieces` (`id`, `at` in map tiles, `rot`, `mirror`, `ys`, and `lift`, in tiles, where a piece does not stand on the
floor). A map with a row in `plans.json` gets its own arrangement of the same pieces (GH-3272); any other gets the
approved Wadi Halam IV grammar. A person then hand-edits the list, and nothing regenerates it behind their back: `--write` REFUSES a map that
already carries a block unless `--force` is given, and `--check` says whether a committed block is still the grammar's
output or has been edited by hand.

The kit comes from the registry, `tools/backdrop/kits.json` (one table; `tools/src/backdrop_kits.test.ts` pins every
other copy against it): `--kit=<id>`, else the map's own block's kit, else the kit its row in the region table
(`tools/backdrop/regions.json`) names. A kit that is ruled but not built yet is refused, and so is a valley the kit's
grammar cannot lay out. A kit's row also says WHICH grammar (`layout`: `valley`, or `hills`, GH-3308) and the softer
fog edge a fresh block starts with (`fog_edge`, written into the block, then the map's own to change). Only an `ns` valley has a grammar so far, on any square-ish map whose sides are multiples of 16
tiles (48, 80, 96). The `y` pairs of the render-2 mock are not written: the runtime bakes every vertex height from the
floor at load.

    pnpm backdrop:layout -- --map=wadi_halam_4                # print the block
    pnpm backdrop:layout -- --map=wadi_halam_2 --write        # put it in a map that has none
    pnpm backdrop:layout -- --map=wadi_halam_4 --write --force   # overwrite a block (hand edits are lost)
    pnpm backdrop:layout -- --check                           # every committed block: grammar output, or hand-edited?
    pnpm backdrop:layout -- --map=rujm_sawda --kit=wadi_halam_kit --valley=ns   # try the grammar on a map (print only)
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import kitlib as K  # noqa: E402

REGISTRY = os.path.join(HERE, "kits.json")
REGIONS = os.path.join(HERE, "regions.json")
PLANS = os.path.join(HERE, "plans.json")
MAPS = os.path.join(K.REPO, "data", "maps")

#: exit codes: 0 done (or every block is the grammar's), 1 `--check` found a block that differs, 2 refused
EXIT_DIFFERS = 1
EXIT_REFUSED = 2


def refuse(msg):
    print("backdrop:layout: REFUSED: " + msg, file=sys.stderr)
    sys.exit(EXIT_REFUSED)


def read_json(path):
    with open(path) as fh:
        return json.load(fh)


def kits():
    return read_json(REGISTRY)["kits"]


def tidy(v):
    """Whole floats print as ints: `[0.0, 76.0]` -> `[0, 76]`."""
    if isinstance(v, float) and v == int(v):
        return int(v)
    if isinstance(v, list):
        return [tidy(x) for x in v]
    return v


_lifts = {}


def corner_lifts(ys=1.0):
    """The corner terraces' lifts on a corner `ys` high, built from the masters once per process and height (a few seconds)."""
    if ys not in _lifts:
        import layout as L
        _lifts[ys] = L.corner_terrace_lifts(ys=ys)
    return _lifts[ys]


def plan_of(map_id):
    """GH-3272: the map's own arrangement (`plans.json`), or None for the approved grammar."""
    return read_json(PLANS)["plans"].get(map_id)


def resolve_kit(kit_id, valley):
    """The registry row for `kit_id`, refusing an unknown kit, an unbuilt one, or a valley its grammar lacks."""
    reg = kits()
    if kit_id not in reg:
        refuse("kit %r is not in tools/backdrop/kits.json (known: %s)" % (kit_id, ", ".join(sorted(reg))))
    row = reg[kit_id]
    if not row["built"]:
        refuse("kit %r (%s) is ruled but not built yet: it has no GLB and no grammar" % (kit_id, row["label"]))
    if valley not in row["grammar"]:
        refuse("kit %r has no slot grammar for a %r valley (it has: %s)" % (kit_id, valley, ", ".join(row["grammar"]) or "none"))
    return row


def build_block(w, h, valley="ns", crest=48, seed=7, kit="wadi_halam_kit", fog_edge=None, front_back=None, plan=None):
    """The block for a `w` x `h` map. `fog_edge` (tiles) is the map's own where it has one, else the kit row's, else none.
    `front_back` is the region row's: how far each front slope stands back from the edge (the hills only)."""
    import numpy as np
    import layout as L
    import pieces as P
    kit_row = resolve_kit(kit, valley)
    hills = kit_row.get("layout") == "hills"
    if front_back and not hills:
        refuse("front_back is the hills' own (tools/backdrop/regions.json): kit %r lays out a valley" % kit)
    pr = P.PROFILE
    profile = lambda d: float(np.interp(d, pr.d, pr.y))  # noqa: E731
    try:
        if hills:
            pieces = L.layout_hills(w, h, seed=seed, front_back=front_back)
        elif plan is not None:
            seed = plan["seed"]
            pieces = L.layout_plan(w, h, plan, seed=seed, profile=profile, corner_lifts=corner_lifts(plan["ys"]))
        else:
            pieces = L.layout_ns(w, h, seed=seed, profile=profile, corner_lifts=corner_lifts())
    except ValueError as e:
        refuse(str(e))
    out = []
    for pl in pieces:
        row = {"id": pl["id"], "at": tidy(pl["at"]), "rot": pl["rot"]}
        if pl["mirror"]:
            row["mirror"] = True
        if abs(pl["ys"] - 1.0) > 1e-9:
            row["ys"] = pl["ys"]
        if pl.get("lift"):
            # the layout works in metres (the kit's authoring unit); the map file, like `at`, in tiles
            row["lift"] = round(pl["lift"] / K.M_PER_TILE, 3)
        out.append(row)
    edge = {"edge": plan["edge"]} if plan is not None and "edge" in plan else {}
    fog = kit_row.get("fog_edge") if fog_edge is None else fog_edge
    return {"valley": valley, "crest": crest, "seed": seed, **edge, "kit": kit, **({} if fog is None else {"fog_edge": fog}), "pieces": out}


def fresh_for(m, kit=None, valley=None, region=None, seed=None):
    """The grammar's block for map JSON `m`: its own block's parameters where it has one, else its region row's."""
    old = m.get("backdrop") or {}
    region = region or {}
    kit = kit or old.get("kit") or region.get("kit")
    if not kit:
        refuse("%s has no block and no row in tools/backdrop/regions.json: name a kit with --kit" % m["id"])
    valley = valley or old.get("valley") or region.get("valley")
    if not valley:
        refuse("%s: its row in tools/backdrop/regions.json gives no valley axis (null); name one with --valley" % m["id"])
    return build_block(m["width"], m["height"], valley, old.get("crest", 48), old.get("seed", 7) if seed is None else seed, kit, old.get("fog_edge"), region.get("front_back"), plan_of(m["id"]))


def diff_summary(old, new):
    """One line naming what differs between a committed block and a fresh one."""
    out = [k for k in ("valley", "crest", "seed", "edge", "kit", "fog_edge") if old.get(k) != new.get(k)]
    a, b = old.get("pieces", []), new.get("pieces", [])
    if a != b:
        changed = sum(1 for x, y in zip(a, b) if x != y) + abs(len(a) - len(b))
        out.append("pieces (%d committed, %d fresh, %d rows differ)" % (len(a), len(b), changed))
    return ", ".join(out)


def check(paths):
    """Report, per map with a block, whether the block is the grammar's output. Returns the exit code."""
    code = 0
    rows = read_json(REGIONS)["maps"]
    for path in paths:
        m = read_json(path)
        if "backdrop" not in m:
            continue
        fresh = fresh_for(m, region=rows.get(m["id"]))
        if fresh == m["backdrop"]:
            print("%s: the grammar's output (%d pieces)" % (m["id"], len(fresh["pieces"])))
        else:
            print("%s: HAND-EDITED, differs in %s" % (m["id"], diff_summary(m["backdrop"], fresh)))
            code = EXIT_DIFFERS
    return code


def write(path, m, block):
    """Put `block` into the map file and leave every other byte alone: the files are not all formatted alike, and a whole
    file written out again is a diff nobody can read. A fresh block goes after `terrain`; an old one is replaced in place."""
    with open(path) as fh:
        text = fh.read()
    old = re.search(r'^( +)"backdrop": ', text, re.M)
    after = old or re.search(r'^( +)"(?:terrain|height)": [^\n]*,\n(?! +"terrain")', text, re.M)
    if after is None:
        refuse("%s: no one-key-a-line `terrain` or `height` to put the block after" % m["id"])
    pad = after.group(1)
    body = json.dumps(block, indent=len(pad)).replace("\n", "\n" + pad)
    if old:
        end = old.end() + json.JSONDecoder().raw_decode(text[old.end():])[1]
        text = text[:old.end()] + body + text[end:]
    else:
        text = text[:after.end()] + pad + '"backdrop": ' + body + ",\n" + text[after.end():]
    want = {**m, "backdrop": block}
    if json.loads(text) != want:
        refuse("%s: the block did not go in cleanly; nothing was written" % m["id"])
    with open(path, "w") as fh:
        fh.write(text)


def main():
    argv = [a for a in sys.argv[1:] if a != "--"]
    ap = argparse.ArgumentParser(prog="backdrop:layout")
    ap.add_argument("--map", help="a shipped map id")
    ap.add_argument("--file", help="a map JSON path instead of --map (the tests' copies)")
    ap.add_argument("--kit", help="a kit id from tools/backdrop/kits.json (default: the block's, else the region row's)")
    ap.add_argument("--valley", choices=("ns", "ew"), help="the valley axis (default: the block's, else the region row's)")
    ap.add_argument("--seed", type=int, help="the layout's seed (default: the block's, else 7)")
    ap.add_argument("--write", action="store_true", help="write the block into the map file (refuses an existing block)")
    ap.add_argument("--force", action="store_true", help="with --write: overwrite an existing block, hand edits included")
    ap.add_argument("--check", action="store_true", help="report whether each committed block equals a fresh layout")
    args = ap.parse_args(argv)
    if args.force and not args.write:
        refuse("--force only means something with --write")
    if args.check:
        if args.write or args.kit or args.valley or args.seed is not None:
            refuse("--check compares a block with its own parameters; it takes no --write, --kit, --valley or --seed")
        if args.map or args.file:
            paths = [args.file or os.path.join(MAPS, args.map + ".json")]
        else:
            paths = [os.path.join(MAPS, f) for f in sorted(os.listdir(MAPS)) if f.endswith(".json")]
        sys.exit(check(paths))
    if not (args.map or args.file):
        refuse("name a map with --map (or --file), or run --check")
    path = args.file or os.path.join(MAPS, args.map + ".json")
    m = read_json(path)
    region = read_json(REGIONS)["maps"].get(m["id"])
    if args.write and "backdrop" in m and not args.force:
        fresh = fresh_for(m, args.kit, args.valley, region)
        why = "it is the grammar's output" if fresh == m["backdrop"] else "it is HAND-EDITED (%s)" % diff_summary(m["backdrop"], fresh)
        refuse("%s already carries a backdrop block, and %s; --write --force overwrites it" % (m["id"], why))
    block = fresh_for(m, args.kit, args.valley, region, args.seed)
    if not args.write:
        print(json.dumps(block, indent=2))
        return
    write(path, m, block)
    print("wrote %d pieces (%s) into %s" % (len(block["pieces"]), block["kit"], os.path.relpath(path, K.REPO)))


if __name__ == "__main__":
    main()
