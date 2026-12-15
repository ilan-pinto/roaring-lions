#!/usr/bin/env python3
"""Every call site of the kdf importer's two-bone IK unpacks what it returns (GH-1847, PR 1876 review). Plain python3;
the arity is ASKED OF BLENDER, not assumed.

    python3 tools/test_two_bone_arity.py [--blender=<path>]     (or BLENDER_BIN; refuses to run without Blender)

GH-1847 widened `_two_bone` in tools/units/import_meshy_kdf_team.py to six values while
tools/units/import_meshy_crew_team.py imports it and unpacks FIVE at two sites (the launcher crews' re-seat and the
elbow-swivel search): the next re-import of rpg, manpad, recoilless or at_nlos would have raised ValueError, and no
test ran that path. `_two_bone` is five values again and the hinged solve is `_two_bone_hinged` (six).

  1. Blender imports both importers (the crew one imports `_two_bone` from the kdf one: its own path) and calls
     `_two_bone` and `_two_bone_hinged` on one arm, reporting each return's length.
  2. Every `<targets> = _two_bone(...)` / `= _two_bone_hinged(...)` in tools/**/*.py unpacks exactly that many names,
     and at least the three known sites are found (a sweep that finds none passes nothing).
"""
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)

PROBE = r"""
import sys, json
sys.path.insert(0, %(units)r); sys.path.insert(0, %(tools)r)
import import_meshy_kdf_team as kdf
import import_meshy_crew_team as crew  # imports kdf._two_bone: the caller's own path
from mathutils import Vector
S, E, W, T = Vector((0, 0.2, 1.3)), Vector((0, 0.25, 1.0)), Vector((0, 0.3, 0.75)), Vector((0.3, 0.1, 1.1))
plain = kdf._two_bone(S, E, W, T, (0.0, 0.5, -1.0))
hinged_fn = getattr(kdf, "_two_bone_hinged", None)
hinged = hinged_fn(S, E, W, T, (0.0, 0.5, -1.0), (1.0, 0.0, 0.0)) if hinged_fn else None
print("ARITY " + json.dumps({"_two_bone": len(plain), "_two_bone_hinged": len(hinged) if hinged is not None else None,
                             "crew_binds_kdf": crew._two_bone is kdf._two_bone}))
"""


def blender_bin():
    for a in sys.argv[1:]:
        if a.startswith("--blender="):
            return a.split("=", 1)[1]
    return os.environ.get("BLENDER_BIN") or shutil.which("blender")


def ask_blender(exe):
    code = PROBE % {"units": os.path.join(HERE, "units"), "tools": HERE}
    out = subprocess.run([exe, "-b", "--factory-startup", "--python-expr", code], capture_output=True, text=True)
    for line in out.stdout.splitlines():
        if line.startswith("ARITY "):
            return json.loads(line[6:])
    raise SystemExit(f"test_two_bone_arity: Blender did not report (exit {out.returncode}):\n{out.stdout[-2000:]}\n{out.stderr[-2000:]}")


CALL = re.compile(r"^\s*([A-Za-z_][\w\s,]*?)\s*=\s*(_two_bone(?:_hinged)?)\(", re.M)


def call_sites():
    sites = []
    for root, dirs, files in os.walk(HERE):
        dirs[:] = [d for d in dirs if d not in ("node_modules", "__pycache__")]
        for f in files:
            if not f.endswith(".py") or f == os.path.basename(__file__):
                continue
            path = os.path.join(root, f)
            text = open(path, encoding="utf-8").read()
            for m in CALL.finditer(text):
                targets = [t for t in (x.strip() for x in m.group(1).split(",")) if t]
                line = text.count("\n", 0, m.start()) + 1
                sites.append((os.path.relpath(path, REPO), line, m.group(2), len(targets)))
    return sites


def main():
    exe = blender_bin()
    if not exe:
        raise SystemExit("test_two_bone_arity: no Blender (pass --blender=<path> or set BLENDER_BIN)")
    arity = ask_blender(exe)
    print(f"Blender: _two_bone returns {arity['_two_bone']}, _two_bone_hinged {arity['_two_bone_hinged']}; "
          f"the crew importer binds the kdf function: {arity['crew_binds_kdf']}")
    bad = []
    if not arity["crew_binds_kdf"]:
        bad.append("import_meshy_crew_team._two_bone is not import_meshy_kdf_team._two_bone (the check reads the wrong function)")
    sites = call_sites()
    for path, line, fn, n in sites:
        ok = arity.get(fn) is not None and n == arity[fn]
        print(f"{'ok  ' if ok else 'FAIL'} {path}:{line} {fn} unpacks {n}, returns {arity[fn]}")
        if not ok:
            bad.append(f"{path}:{line}: {fn} unpacks {n} values, returns {arity[fn]}")
    found = {(p, fn) for p, _l, fn, _n in sites}
    for need in (("tools/units/import_meshy_crew_team.py", "_two_bone"), ("tools/units/import_meshy_kdf_team.py", "_two_bone_hinged")):
        if need not in found:
            bad.append(f"no {need[1]} call site found in {need[0]} (the sweep is blind)")
    if sum(1 for p, _l, fn, _n in sites if p.endswith("import_meshy_crew_team.py") and fn == "_two_bone") < 2:
        bad.append("expected both of the crew importer's _two_bone call sites")
    if bad:
        print("\n".join(["test_two_bone_arity: FAIL"] + bad))
        sys.exit(1)
    print(f"test_two_bone_arity: {len(sites)} call sites ok")


if __name__ == "__main__":
    main()
