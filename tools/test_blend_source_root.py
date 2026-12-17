#!/usr/bin/env python3
"""The `.blend` source root (GH-2449): the helper, and no home path in any tracked tool.

    python3 tools/test_blend_source_root.py

No Blender. `tools/blend_source_root.py` resolves where the git-ignored `art/blend/` sources
are read from; every exporter goes through it. Cases:

  1. RL_BLEND_SOURCE_ROOT set               -> that directory, `~` expanded, made absolute
  2. unset or empty                         -> this repository's root, never a home directory and
     never the working directory (checked from a temp cwd, with a fresh import of the helper made
     there, because CI runs from the repo root where cwd and the root are the same path)
  3. a source that is not there             -> SystemExit naming the path tried and the variable
  4. every tracked tools/**/*.py            -> no string or bytes literal (or line of one) that
     starts with a home-directory path, no `expanduser("~...")` or `Path("~...").expanduser()`,
     no `expandvars` of $HOME, no `Path.home()`, no read of HOME/USERPROFILE. Files that must
     hold such literals are named in ALLOWED_HOME_LITERALS.
  5. the scanner, and the tree loop that drives it, on fixtures -> red on each shape, quiet on
     the legitimate ones

Known gaps, not caught: a home path assembled from pieces (`os.path.join("/", "Users", ...)`,
`"/" + "Users"`), `/root/`, and a path read from a config file or argv. The scanner is a
tripwire for the shape that shipped (a literal), not a proof.
"""
import ast
import importlib.util
import os
import re
import subprocess
import sys
import tempfile
import unittest
from contextlib import contextmanager
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
#: Computed here, not imported from the helper: the oracle takes its own answer.
REPO = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import blend_source_root as bsr  # noqa: E402

VAR = "RL_BLEND_SOURCE_ROOT"

#: A string literal, or any line of one with its leading whitespace stripped, that starts with
#: one of these names somebody's home directory.
HOME_PREFIXES = ("/Users/", "/home/", "~/", "C:\\Users", "C:/Users")

#: Tracked files allowed to contain home-path literals, each named with its reason. Nothing
#: else is exempt.
ALLOWED_HOME_LITERALS = {
    "tools/test_blend_source_root.py": "this check's own prefixes and its scanner fixtures",
}

#: One top-level and one nested tool that must be in the walk, so a pathspec that stops
#: recursing (or only recurses) is caught, and a floor near today's 299 files.
MUST_LIST = ("tools/export_mesh_vfx.py", "tools/vehicles/export_meshy_d9.py")
MIN_TRACKED_TOOLS = 280

_HOME_ENV_NAMES = ("HOME", "USERPROFILE")
_HOME_VARS = re.compile(r"\$HOME\b|\$\{HOME\}|%USERPROFILE%|%HOMEPATH%")


def _starts_home(text, skip_first_line=False):
    lines = text.splitlines() or [text]
    if skip_first_line:
        lines = lines[1:]
    return any(line.lstrip().startswith(HOME_PREFIXES) for line in lines)


def _call_name(func):
    if isinstance(func, ast.Attribute):
        return func.attr
    if isinstance(func, ast.Name):
        return func.id
    return None


def _is_environ(node):
    return (isinstance(node, ast.Attribute) and node.attr == "environ") or (
        isinstance(node, ast.Name) and node.id == "environ"
    )


def _first_str(call):
    first = call.args[0] if call.args else None
    return first.value if isinstance(first, ast.Constant) and isinstance(first.value, str) else None


def _scan_ast(tree):
    # An f-string fragment that FOLLOWS an interpolation (`f"{a}/Users/x"`) is not the start of
    # a path: `a` decides where it points. Such a fragment is checked only from its second line
    # on, where a line does begin fresh.
    trailing = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.JoinedStr):
            for i, part in enumerate(node.values):
                if i and isinstance(node.values[i - 1], ast.FormattedValue):
                    trailing.add(id(part))
    hits = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes)):
            value = node.value.decode("latin-1") if isinstance(node.value, bytes) else node.value
            if _starts_home(value, skip_first_line=id(node) in trailing):
                hits.append((node.lineno, f"home-path literal {value.strip()[:70]!r}"))
        elif isinstance(node, ast.Call):
            name = _call_name(node.func)
            first_str = _first_str(node)
            if name == "expanduser" and first_str is not None and first_str.startswith("~"):
                hits.append((node.lineno, f"expanduser({first_str!r})"))
            elif (
                name == "expanduser"
                and not node.args
                and isinstance(node.func, ast.Attribute)
                and isinstance(node.func.value, ast.Call)
                and (_first_str(node.func.value) or "").startswith("~")
            ):
                hits.append((node.lineno, f"Path({_first_str(node.func.value)!r}).expanduser()"))
            elif name == "expandvars" and first_str is not None and _HOME_VARS.search(first_str):
                hits.append((node.lineno, f"expandvars({first_str!r})"))
            elif name == "home" and isinstance(node.func, ast.Attribute) and _call_name(node.func.value) == "Path":
                hits.append((node.lineno, "Path.home()"))
            elif first_str in _HOME_ENV_NAMES and (
                name == "getenv" or (name == "get" and isinstance(node.func, ast.Attribute) and _is_environ(node.func.value))
            ):
                hits.append((node.lineno, f"reads {first_str}"))
        elif isinstance(node, ast.Subscript) and _is_environ(node.value):
            key = node.slice
            if type(key).__name__ == "Index":  # Python 3.8 wraps a subscript in ast.Index
                key = key.value
            if isinstance(key, ast.Constant) and key.value in _HOME_ENV_NAMES:
                hits.append((node.lineno, f"reads environ[{key.value!r}]"))
    return hits


#: For a tracked file Python cannot parse (one exists: tools/vehicles/export_meshy_eitan.py,
#: prose after its docstring), the same rules by regex, so a broken file is not a blind spot.
_FALLBACK = (
    re.compile(r"""[rRbBuUfF]*['"]{1,3}\s*(""" + "|".join(re.escape(p) for p in HOME_PREFIXES) + ")"),
    re.compile(r"""expanduser\(\s*[rRuU]?['"]~"""),
    re.compile(r"""Path\(\s*[rRuU]?['"]~[^'"]*['"]\s*\)\.expanduser\("""),
    re.compile(r"""expandvars\([^)]*(\$HOME\b|\$\{HOME\}|%USERPROFILE%|%HOMEPATH%)"""),
    re.compile(r"""\bPath\.home\("""),
    re.compile(r"""(getenv\(|environ\.get\(|environ\[)\s*['"](HOME|USERPROFILE)['"]"""),
)


def _scan_text(text):
    hits = []
    for n, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith("#"):
            continue
        if any(rx.search(line) for rx in _FALLBACK) or line.lstrip().startswith(HOME_PREFIXES):
            hits.append((n, f"(unparsed file) {line.strip()[:70]!r}"))
    return hits


def scan_source(text, name="<fixture>"):
    """Every home-path use in one file's text, as `name:line: what` strings."""
    try:
        hits = _scan_ast(ast.parse(text, name))
    except SyntaxError:
        hits = _scan_text(text)
    return [f"{name}:{line}: {what}" for line, what in sorted(set(hits))]


def scan_tree(root, files, allowed=ALLOWED_HOME_LITERALS):
    """Every hit in `files` (paths relative to `root`), skipping only the `allowed` ones."""
    hits = []
    for rel in files:
        if rel in allowed:
            continue
        with open(os.path.join(root, rel), encoding="utf-8") as fh:
            hits.extend(scan_source(fh.read(), rel))
    return hits


def tracked_tool_sources():
    out = subprocess.run(
        ["git", "ls-files", "-z", "--", "tools/*.py"], cwd=REPO, check=True, capture_output=True
    ).stdout.decode("utf-8")
    return sorted(p for p in out.split("\0") if p)


@contextmanager
def _cwd(path):
    before = os.getcwd()
    os.chdir(path)
    try:
        yield
    finally:
        os.chdir(before)


def _fresh_helper():
    """A new copy of the helper module, executed now, so module-level state sees today's cwd."""
    spec = importlib.util.spec_from_file_location("_bsr_fresh", os.path.join(HERE, "blend_source_root.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class BlendSourceRoot(unittest.TestCase):
    def test_variable_is_honoured(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(bsr.blend_source_root({VAR: tmp}), os.path.abspath(tmp))
            self.assertEqual(
                bsr.blend_source("art", "blend", "enemy", "building 3 ", environ={VAR: tmp}),
                os.path.join(os.path.abspath(tmp), "art", "blend", "enemy", "building 3 "),
            )
        self.assertEqual(bsr.blend_source_root({VAR: "~/rl-src"}), os.path.join(os.path.expanduser("~"), "rl-src"))
        self.assertEqual(bsr.blend_source_root({VAR: "rel/src"}), os.path.join(os.getcwd(), "rel", "src"))

    def test_reads_the_process_environment_by_default(self):
        with tempfile.TemporaryDirectory() as tmp:
            with mock.patch.dict(os.environ, {VAR: tmp}):
                self.assertEqual(bsr.blend_source_root(), os.path.abspath(tmp))
                self.assertEqual(bsr.blend_source("art"), os.path.join(os.path.abspath(tmp), "art"))

    def test_unset_falls_back_to_the_repository_root(self):
        env = {k: v for k, v in os.environ.items() if k != VAR}
        # From a cwd that is NOT the repository: CI runs from the root, where "the working
        # directory" and "the repository root" are one path and cannot be told apart.
        with tempfile.TemporaryDirectory() as tmp, _cwd(tmp):
            self.assertNotEqual(os.path.realpath(os.getcwd()), os.path.realpath(REPO))
            for mod in (bsr, _fresh_helper()):
                with self.subTest(module=mod.__name__):
                    self.assertEqual(mod.blend_source_root({}), REPO)
                    self.assertEqual(mod.blend_source_root({VAR: ""}), REPO)
                    self.assertEqual(mod.blend_source("art", "blend", environ={}), os.path.join(REPO, "art", "blend"))
                    with mock.patch.dict(os.environ, env, clear=True):
                        self.assertEqual(mod.blend_source_root(), REPO)

    def test_missing_source_names_the_path_and_the_variable(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing = os.path.join(tmp, "art", "blend", "nope.blend")
            for env in ({VAR: tmp}, {}):
                with self.assertRaises(SystemExit) as caught:
                    bsr.require_blend_source(missing, environ=env)
                message = str(caught.exception.code)
                self.assertIn(missing, message)
                # The instruction itself, not merely the name: the status clause names it too.
                self.assertIn(f"Set {VAR} to", message)
            self.assertIn(f"{VAR}={tmp}", bsr.missing_source_message(missing, {VAR: tmp}))
            present = os.path.join(tmp, "here.blend")
            open(present, "wb").close()
            self.assertEqual(bsr.require_blend_source(present, environ={}), present)


class ScannerFixtures(unittest.TestCase):
    """The scanner on literal inputs: each shape it must catch, and the uses it must leave alone."""

    RED = {
        "literal": 'SRC_DIR = "/Users/someone/dev/rl/art/blend/KDF"\n',
        "linux literal": "ROOT = '/home/someone/rl'\n",
        "tilde literal": 'ROOT = "~/dev/rl"\n',
        "windows literal": 'ROOT = r"C:\\Users\\someone\\rl"\n',
        "windows forward-slash literal": 'ROOT = "C:/Users/someone/rl"\n',
        "bytes literal": 'ROOT = b"/Users/someone/rl"\n',
        "f-string head": 'ROOT = f"/Users/{who}/rl"\n',
        "f-string fragment's later line": 'DOC = f"""{a} sources:\n    /Users/someone/rl\n"""\n',
        "docstring line": '"""Sources:\n\n    /Users/someone/dev/rl/art/blend/\n"""\n',
        "in a tuple": 'ROOTS = (REPO, "/Users/someone/dev/rl")\n',
        "expanduser tilde": 'import os\nX = os.path.join(os.path.expanduser("~"), "dev")\n',
        "expanduser tilde path": "from os.path import expanduser\nX = expanduser('~/dev/rl')\n",
        "Path(~).expanduser": "from pathlib import Path\nX = Path('~').expanduser() / 'dev'\n",
        "expandvars HOME": 'import os\nX = os.path.expandvars("$HOME/dev/rl")\n',
        "expandvars {HOME}": 'import os\nX = os.path.expandvars("${HOME}")\n',
        "expandvars USERPROFILE": 'import os\nX = os.path.expandvars("%USERPROFILE%\\\\rl")\n',
        "Path.home": "from pathlib import Path\nX = Path.home() / 'dev'\n",
        "pathlib.Path.home": "import pathlib\nX = pathlib.Path.home()\n",
        "environ HOME": 'import os\nX = os.environ["HOME"]\n',
        "getenv HOME": 'import os\nX = os.getenv("HOME")\n',
        "environ.get USERPROFILE": 'import os\nX = os.environ.get("USERPROFILE")\n',
        "unparsable file": '"""doc"""\n\nprose that is not python\nSRC = "/Users/someone/rl"\n',
        "unparsable file, bytes": 'prose that is not python\nSRC = b"/home/someone/rl"\n',
        "unparsable file, Path(~).expanduser": 'prose that is not python\nX = Path("~").expanduser()\n',
        "unparsable file, expandvars": 'prose that is not python\nX = expandvars("$HOME")\n',
    }
    GREEN = {
        "expanduser of a variable": "import os\ndef f(src):\n    return os.path.expanduser(src)\n",
        "Path(var).expanduser": "from pathlib import Path\ndef f(src):\n    return Path(src).expanduser()\n",
        "expandvars of another variable": 'import os\nX = os.path.expandvars("$TMPDIR/rl")\n',
        "f-string fragment after an interpolation": 'X = f"{root}/Users/x"\n',
        "path mid-sentence": '"""Copied from art/blend/ on /Users/ machines, once."""\n',
        "comment": "# /Users/someone/dev/rl\nX = 1\n",
        "repo-relative": 'import os\nX = os.path.join(REPO, "art", "blend")\n',
        "other environ key": 'import os\nX = os.environ.get("RL_BLEND_SOURCE_ROOT")\n',
    }

    def test_each_shape_is_caught(self):
        for label, text in self.RED.items():
            with self.subTest(label):
                self.assertTrue(scan_source(text, label), f"scanner missed: {label}")

    def test_legitimate_uses_are_quiet(self):
        for label, text in self.GREEN.items():
            with self.subTest(label):
                self.assertEqual(scan_source(text, label), [])


class TreeLoop(unittest.TestCase):
    """`scan_tree`, the loop the real check runs, over a temp-dir tree with known contents."""

    def test_reports_every_bad_file_and_only_skips_the_allowed_one(self):
        files = {
            "tools/clean.py": 'X = "art/blend"\n',
            "tools/bad_top.py": 'SRC = "/Users/someone/rl"\n',
            "tools/sub/bad_nested.py": "import os\nX = os.path.expanduser('~')\n",
            "tools/allowed.py": 'FIXTURE = "/home/someone/rl"\n',
        }
        with tempfile.TemporaryDirectory() as tmp:
            for rel, text in files.items():
                os.makedirs(os.path.dirname(os.path.join(tmp, rel)), exist_ok=True)
                with open(os.path.join(tmp, rel), "w", encoding="utf-8") as fh:
                    fh.write(text)
            hits = scan_tree(tmp, sorted(files), allowed={"tools/allowed.py": "fixture"})
        self.assertEqual(
            [h.split(":")[0] for h in hits], ["tools/bad_top.py", "tools/sub/bad_nested.py"], "\n".join(hits)
        )


class TrackedToolsHaveNoHomePaths(unittest.TestCase):
    def test_no_tracked_tool_names_a_home_directory(self):
        files = tracked_tool_sources()
        for must in MUST_LIST:
            self.assertIn(must, files, f"git ls-files missed {must}: the walk itself is broken")
        self.assertGreaterEqual(len(files), MIN_TRACKED_TOOLS, "git ls-files found too few tools")
        for allowed in ALLOWED_HOME_LITERALS:
            self.assertTrue(os.path.isfile(os.path.join(REPO, allowed)), f"allow-list names no file: {allowed}")
        hits = scan_tree(REPO, files)
        self.assertEqual(
            hits,
            [],
            "home-directory paths in tracked tools (resolve sources through tools/blend_source_root.py; "
            f"set {VAR} for a checkout elsewhere):\n  " + "\n  ".join(hits),
        )


if __name__ == "__main__":
    unittest.main()
