"""GH-1904: no NC, ND, SA or Sampling+ license ships, whatever an allow-list says.

Run: python3 tools/test_validate_audio_license.py
Exits non-zero on failure. Standard library only.

`validate_audio.check_licensed_file` refuses a clip whose license string carries a NonCommercial, NoDerivatives or ShareAlike
term, or Freesound's Sampling+, BEFORE it consults the allow-list. So the rule holds even if someone widens an allow-list by
mistake: the cases below pass an allow-list that names the bad license and still expect the refusal. Oracles are literal
license strings, in the spellings the sources use (SPDX ids, Openverse's lower-case codes, Freesound's display names).
Red-first: with the `forbidden_license_term` check removed from `check_licensed_file`, every refusal case below fails.
"""
import importlib.util
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def load():
    spec = importlib.util.spec_from_file_location("validate_audio", os.path.join(HERE, "validate_audio.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


REFUSED = [
    "CC-BY-NC-4.0",
    "CC-BY-ND-4.0",
    "CC-BY-SA-4.0",
    "CC-BY-NC-SA-3.0",
    "CC-BY-NC-ND-4.0",
    "by-nc 4.0",
    "by-sa 4.0",
    "cc by-nd 3.0",
    "sampling+ 1.0",
    "Sampling Plus 1.0",
]
CLEAN = ["CC0-1.0", "public-domain", "CC-BY-3.0", "CC-BY-4.0", "LicenseRef-owned"]


def main():
    mod = load()
    failures = []
    scratch = tempfile.mkdtemp(prefix="validate_audio_license_")

    def run(lic, licenses):
        out = []
        entry = {"file": "x/x_01.ogg", "license": lic, "source": "https://example.org/x", "credit": "someone"}
        mod.check_licensed_file(entry, out, mod.MAX_BYTES, licenses=licenses, audio_dir=scratch)
        return [f for f in out if "forbidden term" in f]

    for lic in REFUSED:
        # The allow-list here NAMES the bad license: the refusal must come from the term rule, not from the list.
        hits = run(lic, {lic: True})
        ok = len(hits) == 1
        print(f"{'ok  ' if ok else 'FAIL'} refused: {lic!r}")
        if not ok:
            failures.append(f"{lic!r} was not refused for its term (got {hits})")
    for lic in CLEAN:
        hits = run(lic, {lic: False})
        ok = not hits
        print(f"{'ok  ' if ok else 'FAIL'} clean: {lic!r}")
        if not ok:
            failures.append(f"{lic!r} was refused: {hits}")
    # Every license an allow-list names today is clean under the rule, so the rule can never contradict a shipped clip.
    for name in ("ALLOWED_LICENSES", "VOICE_LICENSES", "SUPPORT_LICENSES"):
        for lic in getattr(mod, name):
            if mod.forbidden_license_term(lic) is not None:
                failures.append(f"{name} names {lic!r}, which carries a forbidden term")

    if failures:
        print("\n".join(failures), file=sys.stderr)
        return 1
    print("validate_audio license terms: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
