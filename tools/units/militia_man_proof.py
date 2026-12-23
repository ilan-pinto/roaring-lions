"""Step 1 of the Heavy MG Team (GH-2802 plan section 3.2) and of the Observer Team (GH-2803): the whole proof, one command.

    python3 tools/units/militia_man_proof.py --work=/some/scratch/dir

1. Regenerates the base `13f667ff+militia-gear` into the work directory. `militia_cell_gear.py` writes to the shipped
   `art/meshes/militia_cell.glb`, so its output path is pointed here first: the shipped file is never written.
2. Cuts each man (`militia_man_cut.py`).
3. Compares him with the same man in the base (`militia_man_compare.py`, which holds the bar).
4. Damages the cut one way at a time and requires the comparison to fail (`militia_man_falsify.py`).

Exit 0 = both men passed and every damage was seen. The cut files stay in the work directory. Needs numpy and Pillow;
no Blender, no render, no Meshy.
"""
import argparse
import hashlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True

import militia_cell_gear as gear  # noqa: E402
import militia_man_compare as compare  # noqa: E402
import militia_man_cut as cutter  # noqa: E402
import militia_man_falsify as falsify  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--work", required=True, help="a scratch directory outside the repository")
    ap.add_argument("--man", action="append", choices=list(gear.MEN), help="default: both")
    a = ap.parse_args(argv)
    work = os.path.realpath(a.work)
    if os.path.commonpath([work, os.path.realpath(REPO)]) == os.path.realpath(REPO):
        ap.error("--work is inside the repository")
    os.makedirs(work, exist_ok=True)
    base = os.path.join(work, "base.glb")
    gear.OUT = base
    gear.main()
    with open(base, "rb") as fh:
        raw = fh.read()
    print(f"base: 13f667ff+militia-gear, {len(raw)} bytes, sha256 {hashlib.sha256(raw).hexdigest()}")
    failed = 0
    for man in a.man or gear.MEN:
        print(f"== {man}")
        one = os.path.join(work, f"{man}.glb")
        args = [f"--base={base}", f"--man={man}"]
        cutter.main(args + [f"--out={one}"])
        failed += compare.main(args + [f"--cut={one}"])
        failed += falsify.main(args + [f"--cut={one}"])
    print("proof: PASS" if not failed else f"proof: FAIL ({failed})")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
