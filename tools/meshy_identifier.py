#!/usr/bin/env python3
"""GH-1422: Meshy's machine-readable identifier, kept in every Meshy-origin shipped model.

Meshy's Terms of Service (19 Sep 2026) section 2.4: do not remove, alter, disable or tamper with the
machine-readable identifiers the Service includes to mark output as AI-generated. The GH-933 census
(`docs/ASSET_PROVENANCE.md`, "the section 2.4 AI-identifier census") found one: the raw download's glTF
`asset.generator` (`meshy-scene`, `libmeshy`, or the exporter Meshy's own pipeline used). Our
Blender re-export and `encode:meshes` both replace that string, so it is carried instead as
`asset.extras.rl_source_generator` (a list: one value per distinct raw generator of the file's Meshy
sources) beside `asset.extras.rl_meshy_tasks` (the source tasks), written into the JSON chunk only
by `pnpm identify:meshes` (`tools/src/meshes/meshy-identifier.ts`) and kept by every
gltf-transform pass after it.

This script owns the MANIFEST, `art/meshy/source-generators.json`: for every Meshy-origin GLB under
`art/meshes/` (the register's own answer: its row's "AI-generated" cell says Yes and names Meshy),
the Meshy tasks it was made from and each task's raw `asset.generator`, read from the raw download.

    python3 tools/meshy_identifier.py --list-meshy-origin
        the Meshy-origin set as JSON (the gate, `tools/src/meshy_identifier.test.ts`, reads this)
    python3 tools/meshy_identifier.py --update [--raw-root DIR ...]
        add every Meshy-origin file the manifest lacks, with the sources the register row names
        (ledger names and task ids, resolved through `art/meshy/ledger.jsonl`), then fill each
        source's generator from the first raw root that holds its download. Never overwrites a
        value already recorded, and never drops an entry a person filled by hand.

**The resolution is a PROPOSAL, never a record.** A row names its sources in prose, and a task id or a
ledger name quoted there is not always a source (and a source quoted only as "Meshy part `x`" or a
supplied web export is missed). So every new entry is written `"verified": false`; a person who has
checked it against the register (and the importer that read the raw file) sets `"verified": true`.
Only a verified entry whose every source has a generator is COMPLETE; only a complete entry is
stamped and gated. A row with nothing resolvable keeps `"sources": []` and a `todo` quoting the row.
Pure Python, no Blender, no network, no Meshy call.
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import check_provenance_register as register  # noqa: E402  (the one register parser)

MANIFEST = os.path.join("art", "meshy", "source-generators.json")
LEDGER = os.path.join("art", "meshy", "ledger.jsonl")
DOC = os.path.join("docs", "ASSET_PROVENANCE.md")
AI_COLUMN = 5  # Files | What it is | Made from | Tool | AI-generated | Rights | Record


def glb_asset(path):
    """The glTF `asset` object of a GLB, from its JSON chunk."""
    with open(path, "rb") as fh:
        head = fh.read(20)
        if len(head) < 20 or head[:4] != b"glTF":
            raise ValueError(f"{path}: not a GLB")
        length = int.from_bytes(head[12:16], "little")
        return json.loads(fh.read(length).decode("utf-8")).get("asset", {})


def register_rows(root):
    text = open(os.path.join(root, DOC), encoding="utf-8").read()
    return text.splitlines(), register.register_patterns(text)


def is_meshy_cell(cell):
    return re.match(r"\s*(\*\*)?Yes", cell) is not None and "Meshy" in cell


def meshy_origin(root):
    """{art/meshes path: register row cells} for every tracked Meshy-origin GLB, sorted."""
    lines, pats = register_rows(root)
    out = {}
    for f in sorted(register.tracked(root, ["art/meshes"])):
        if not f.endswith(".glb"):
            continue
        rows = [ln for ln, p in pats if register.glob_re(p).match(f)]
        if not rows:
            continue  # check_provenance_register.py fails this case on its own
        cells = lines[rows[0] - 1].split("|")
        if len(cells) > AI_COLUMN + 1 and is_meshy_cell(cells[AI_COLUMN]):
            out[f] = cells
    return out


def ledger(root):
    with open(os.path.join(root, LEDGER), encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def task_folder(root, task_id):
    """The `art/meshy/<slug>-<date>-<id8>` folder of a task, or None."""
    want = task_id[:8]
    base = os.path.join(root, "art", "meshy")
    for name in sorted(os.listdir(base)):
        if name.endswith("-" + want) and os.path.isdir(os.path.join(base, name)):
            return name
    return None


def resolve(root, cells, entries):
    """The sources the register row names: ledger names and task-id prefixes, resolved."""
    made = cells[3]
    names = re.findall(r"[Ll]edger `([^`]+)`", made)
    prefixes = re.findall(r"\b(01[0-9a-f]{6})\b", made)
    seen, out = set(), []
    for e in entries:
        if e.get("name") in names or any(e["id"].startswith(p) for p in prefixes):
            if e["id"] in seen:
                continue
            seen.add(e["id"])
            out.append({"task": e["id"], "folder": task_folder(root, e["id"]), "generator": None})
    return out


def raw_generator(raw_roots, folder):
    """`asset.generator` of a task's raw download, from the first root that holds one."""
    if folder is None:
        return None
    for raw in raw_roots:
        d = os.path.join(raw, folder)
        if not os.path.isdir(d):
            continue
        for cand in ("model.glb", os.path.join("refine", "model.glb"), os.path.join("remesh", "model.glb")):
            p = os.path.join(d, cand)
            if os.path.isfile(p):
                gen = glb_asset(p).get("generator")
                if gen:
                    return gen
    return None


def is_complete(entry):
    """Verified by a person, with a raw generator recorded for every source."""
    srcs = entry.get("sources") or []
    return entry.get("verified") is True and bool(srcs) and all(s.get("generator") for s in srcs)


def update(root, raw_roots):
    path = os.path.join(root, MANIFEST)
    manifest = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
    files = manifest.setdefault("files", {})
    entries = ledger(root)
    origin = meshy_origin(root)
    for f, cells in origin.items():
        if f in files:
            continue
        srcs = resolve(root, cells, entries)
        entry = {"verified": False, "sources": srcs}
        if not srcs:
            entry["todo"] = " ".join(cells[3].split())[:240]
        files[f] = entry
    for f in list(files):
        if f not in origin:
            print(f"meshy_identifier: {f} is in the manifest but not Meshy-origin in the register; left for a person", file=sys.stderr)
    for entry in files.values():
        # GH-2017: a derived entry (`derived_from`, a twin our code made from another manifest file) has no sources of its
        # own; it resolves to its parent's (tools/src/meshes/meshy-identifier.ts) and is left exactly as written.
        for s in entry.get("sources", []):
            if s.get("generator") is None:
                s["generator"] = raw_generator(raw_roots, s.get("folder"))
    manifest["files"] = dict(sorted(files.items()))
    manifest["$comment"] = (
        "GH-1422. Per Meshy-origin art/meshes GLB, its Meshy source tasks and each one's raw glTF "
        "asset.generator. Written by tools/meshy_identifier.py --update; stamped into the GLBs by "
        "pnpm identify:meshes; gated by tools/src/meshy_identifier.test.ts."
    )
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(dict(sorted(manifest.items())), fh, indent=2)
        fh.write("\n")
    complete = sum(1 for e in files.values() if is_complete(e))
    derived = sum(1 for e in files.values() if "derived_from" in e)
    print(f"meshy_identifier: {len(files)} Meshy-origin files, {complete} complete, {len(files) - complete - derived} pending, "
          f"{derived} derived (each resolves to its parent)")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--list-meshy-origin", action="store_true")
    ap.add_argument("--update", action="store_true")
    ap.add_argument("--raw-root", action="append", default=[], help="a directory of raw Meshy task folders (default: art/meshy)")
    a = ap.parse_args(argv)
    root = register.repo_root()
    if a.list_meshy_origin:
        json.dump(sorted(meshy_origin(root)), sys.stdout)
        print()
        return 0
    if a.update:
        update(root, [os.path.join(root, "art", "meshy")] + a.raw_root)
        return 0
    ap.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
