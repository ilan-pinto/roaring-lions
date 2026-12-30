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
  6. every tracked tools/**/*.py that reads art/blend goes through the helper (GH-2470). Outside
     docstrings and comments, "reads art/blend" is: a string literal naming art/blend, or
     "art", "blend" as a run of path segments (os.path.join / posixpath.join, any `.join` of
     one list or tuple such as os.sep.join, Path(...), .joinpath(...), a Path `/` chain, `+`
     string concatenation, or any call's string arguments). Three rules:
       - such a file must call blend_source or blend_source_root, imported from
         blend_source_root (a local def, assignment or parameter of that name does not count);
       - every blend_source(...) call whose arguments name art/blend must have its joined
         arguments START at art/blend: blend_source(REPO, "art", "blend") and a REPO-rooted
         join, f-string or `+` inside it all resolve under REPO, because os.path.join drops
         the root at an absolute part;
       - every art/blend path it BUILDS (a join, chain or literal with art/blend as segments)
         must (a) be an argument of blend_source(...), (b) be rooted at the helper's own answer
         (a helper call, or a name EVERY binding of which is one: a tuple unpack, a for or with
         target, a parameter or an import that rebinds it breaks this), or (c) be relative
         ("art", "blend", ...) and assigned to a name the file passes as the FIRST argument of
         blend_source(...).
     So an exporter that swaps blend_source("art", "blend", ...) for
     os.path.join(REPO, "art", "blend", ...) is red even when it keeps another helper call.
     Files allowed to skip it are named in ALLOWED_BLEND_READERS, and MUST_READ_ART_BLEND must
     still be SEEN reading art/blend, so a rule that goes blind is red rather than quiet.
  7. tools/import_meshy_yahalom.py's `yahalom_src_dir`, compiled alone: RL_YAHALOM_SRC wins over
     RL_BLEND_SOURCE_ROOT, verbatim; unset, the helper decides.

Known gaps, not caught: a home path assembled from pieces (`os.path.join("/", "Users", ...)`,
`"/" + "Users"`), `/root/`, and a path read from a config file or argv. The scanner is a
tripwire for the shape that shipped (a literal), not a proof. The art/blend rule is a tripwire
too. It does not catch:
  - a relative name fed to blend_source (rule c) that is ALSO joined to REPO elsewhere;
  - segments spread from a tuple (`REL = ("art", "blend"); os.path.join(REPO, *REL)`);
  - `+` concatenation it cannot see as one segment ("art" + sep + "blend" through a name);
  - a variable holding "art" or "blend", or a path built by `.format` or `%`;
  - case variants ("Art/Blend") and paths passed as subprocess list arguments;
  - in a file Python cannot parse, anything beyond a regex for "names art/blend and never
    calls the helper";
  - whether the built path is OPENED through require_blend_source: it checks construction only.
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


# --- GH-2470: every tracked tool that reads art/blend goes through the helper -------------------

#: The helper's two path-building functions. A file that reads `art/blend` must call one of them,
#: imported from `blend_source_root` (a same-named local function does not count).
HELPER_MODULE = "blend_source_root"
HELPER_NAMES = ("blend_source", "blend_source_root")

#: Tracked files allowed to mention art/blend without the helper, each named with its reason.
#: Nothing else is exempt. Docstrings and comments are never read by the rule, so the many
#: exporters that describe their sources in prose need no entry.
ALLOWED_BLEND_READERS = {
    "tools/blend_source_root.py": "the helper itself: it defines blend_source and names art/blend only in its "
    "missing-source message",
    "tools/test_blend_source_root.py": "this check's own oracles (expected paths built from literals) and its "
    "scanner fixtures",
}

#: `art/blend` as a PATH: at the start of the text or after a separator, and ending there or at
#: one. "sources under art/blend/ are" (prose, a space before it) is a mention, not a path.
_ART_BLEND_PATH = re.compile(r"(?:^|[/\\])art[/\\]blend(?:[/\\]|$)")
_ART_BLEND_TEXT = re.compile(r"(?<![A-Za-z0-9_])art[/\\]blend(?![A-Za-z0-9_])")
_ART_BLEND_RELATIVE = re.compile(r"art[/\\]blend(?:[/\\]|$)")
#: Callables that build a path from segments: os.path.join, posixpath.join, "/".join([...]),
#: Path(...), PurePath(...), Path(...).joinpath(...).
_PATH_CALLS = ("join", "joinpath", "Path", "PurePath", "PosixPath", "PurePosixPath", "WindowsPath", "PureWindowsPath")
_HOLE = "\0"  # a segment whose value the scan cannot know (a name, a call, an interpolation)


def _walk(tree):
    """`ast.walk(tree)` once per tree: every helper of the art/blend rule walks the whole module, and a list it walked once is
    the same nodes in the same order (the tree is never changed). The cost is what devops measured on PR 2476."""
    nodes = getattr(tree, "_rl_nodes", None)
    if nodes is None:
        nodes = list(ast.walk(tree))
        tree._rl_nodes = nodes
    return nodes


def _helper_aliases(tree):
    """`(names, modules)`: local names bound to the helper's functions, and to its module."""
    names, modules = {}, set()
    for node in _walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == HELPER_MODULE:
            for alias in node.names:
                if alias.name in HELPER_NAMES:
                    names[alias.asname or alias.name] = alias.name
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == HELPER_MODULE:
                    modules.add(alias.asname or alias.name)
    # A name the file rebinds anywhere (a def, an assignment, a parameter) is not the helper.
    shadowed = _locally_bound(tree)
    return {k: v for k, v in names.items() if k not in shadowed}, modules - shadowed


def _locally_bound(tree):
    bound = set()
    for node in _walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            bound.add(node.name)
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            bound.add(node.id)
        elif isinstance(node, ast.arg):
            bound.add(node.arg)
    return bound


def _helper_call(node, aliases):
    """The helper function `node` calls (`"blend_source"` / `"blend_source_root"`), else None."""
    if not isinstance(node, ast.Call):
        return None
    names, modules = aliases
    func = node.func
    if isinstance(func, ast.Name):
        return names.get(func.id)
    if (
        isinstance(func, ast.Attribute)
        and func.attr in HELPER_NAMES
        and isinstance(func.value, ast.Name)
        and func.value.id in modules
    ):
        return func.attr
    return None


def _segments(node, aliases):
    """The path segments `node` builds, as `[(text_or_HOLE, node), ...]`, or None if `node` is
    not a path construction. Nested constructions are flattened into their parent."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return [(node.value, node)]
    if isinstance(node, ast.JoinedStr):
        text = "".join(
            part.value if isinstance(part, ast.Constant) and isinstance(part.value, str) else _HOLE
            for part in node.values
        )
        return [(text, node)]
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Div):
        return _flat(node.left, aliases) + _flat(node.right, aliases)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        # String concatenation: the left's last segment and the right's first are ONE segment,
        # kept on the left's node so `blend_source_root() + "/art/blend"` keeps its root.
        left, right = _flat(node.left, aliases), _flat(node.right, aliases)
        return left[:-1] + [(left[-1][0] + right[0][0], left[-1][1])] + right[1:]
    if isinstance(node, ast.Call) and _helper_call(node, aliases) is None and _call_name(node.func) in _PATH_CALLS:
        func = node.func
        name = _call_name(func)
        if name == "join" and len(node.args) == 1 and isinstance(node.args[0], (ast.List, ast.Tuple)):
            # "/".join([a, b]), os.sep.join([...]), os.path.sep.join((...)): the one list's items.
            return [seg for item in node.args[0].elts for seg in _flat(item, aliases)]
        head = _flat(func.value, aliases) if name == "joinpath" and isinstance(func, ast.Attribute) else []
        return head + [seg for arg in node.args for seg in _flat(arg, aliases)]
    return None


def _flat(node, aliases):
    return _segments(node, aliases) or [(_HOLE, node)]


def _path_text(segments):
    return "/".join(text for text, _ in segments)


def _documentation(tree):
    """ids of string constants that are documentation: any bare string statement (docstrings,
    and the attribute docstrings some tools write after an assignment)."""
    return {
        id(node.value)
        for node in _walk(tree)
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str)
    }


def _parents(tree):
    parents = {}
    for node in _walk(tree):
        for child in ast.iter_child_nodes(node):
            parents[id(child)] = node
    return parents


def _inside_blend_source_args(node, parents, aliases):
    """True when `node` sits in the arguments (not the callee) of a `blend_source(...)` call."""
    child = node
    parent = parents.get(id(child))
    while parent is not None:
        if _helper_call(parent, aliases) == "blend_source" and child is not parent.func:
            return True
        child, parent = parent, parents.get(id(parent))
    return False


def _bindings(tree, parents):
    """`{name: [value node, or None]}` over EVERY binding of a name in the file: a plain
    assignment or walrus records its value; a tuple unpack, a `for` or `with` target, an
    augmented assignment, a parameter, a def or an import records None (value unknown)."""
    out = {}
    for node in _walk(tree):
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
            parent = parents.get(id(node))
            if isinstance(parent, ast.Assign) and any(t is node for t in parent.targets):
                value = parent.value
            elif isinstance(parent, (ast.AnnAssign, ast.NamedExpr)) and parent.target is node:
                value = parent.value
            else:
                value = None
            out.setdefault(node.id, []).append(value)
        elif isinstance(node, ast.arg):
            out.setdefault(node.arg, []).append(None)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            out.setdefault(node.name, []).append(None)
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for alias in node.names:
                out.setdefault(alias.asname or alias.name.split(".")[0], []).append(None)
    return out


def _names_fed_first_to_blend_source(tree, aliases):
    """Names passed as the FIRST argument of `blend_source(...)`: a relative path after another
    argument (`blend_source(REPO, REL)`) is rooted by that argument, not by the helper."""
    used = set()
    for node in _walk(tree):
        if _helper_call(node, aliases) == "blend_source":
            first = node.args[0] if node.args else None
            if isinstance(first, ast.Name):
                used.add(first.id)
    return used


def _blend_source_call_rooted_elsewhere(call, aliases):
    """For a `blend_source(...)` call whose arguments name art/blend: True unless the joined
    arguments START at art/blend. `blend_source(REPO, "art", "blend")`, a join or f-string or
    `+` rooted at REPO, all resolve under REPO: os.path.join drops the root at an absolute part."""
    text = "/".join(_path_text(_flat(arg, aliases)) for arg in call.args)
    return bool(_ART_BLEND_PATH.search(text)) and not _ART_BLEND_RELATIVE.match(text)


def _construction_ok(node, segments, ctx):
    """An art/blend construction goes through the helper when (a) it is an argument of
    `blend_source(...)` (whose joined arguments must then start at art/blend), (b) its root is
    the helper's own answer (a helper call, or a name every binding of which is one), or (c) it
    is RELATIVE ("art", "blend", ...) and assigned to a name that the file passes as the first
    argument of `blend_source(...)`."""
    tree, parents, aliases, bindings, fed = ctx
    if _inside_blend_source_args(node, parents, aliases):
        return True  # the call itself is judged by _blend_source_call_rooted_elsewhere
    root = segments[0][1]
    if _helper_call(root, aliases) is not None:
        return True
    if isinstance(root, ast.Name) and bindings.get(root.id):
        if all(v is not None and _helper_call(v, aliases) is not None for v in bindings[root.id]):
            return True
    if _ART_BLEND_RELATIVE.match(_path_text(segments)):  # relative: starts at art/blend
        parent = parents.get(id(node))
        targets = []
        if isinstance(parent, ast.Assign) and parent.value is node:
            targets = parent.targets
        elif isinstance(parent, ast.AnnAssign) and parent.value is node:
            targets = [parent.target]
        if targets and all(isinstance(t, ast.Name) and t.id in fed for t in targets):
            return True
    return False


def _mentions_in_args(call):
    """True when a call's string arguments name art/blend, whole ("art/blend/x") or as a run of
    segments ("art", "blend") -- whatever the callee, the helper's own calls included."""
    texts = [a.value if isinstance(a, ast.Constant) and isinstance(a.value, str) else _HOLE for a in call.args]
    return bool(_ART_BLEND_TEXT.search("/".join(texts)))


def _blend_read_ast(tree):
    """`(hits, reads)`: the art/blend reads that skip the helper, and whether the file reads
    art/blend at all (outside documentation)."""
    aliases = _helper_aliases(tree)
    docs = _documentation(tree)
    parents = _parents(tree)
    ctx = (tree, parents, aliases, _bindings(tree, parents), _names_fed_first_to_blend_source(tree, aliases))
    hits, reads, calls = [], False, False
    constructions = []
    for node in _walk(tree):
        if id(node) in docs:
            continue
        if isinstance(node, ast.Call):
            calls = calls or _helper_call(node, aliases) is not None
            reads = reads or _mentions_in_args(node)
            if _helper_call(node, aliases) == "blend_source" and _blend_source_call_rooted_elsewhere(node, aliases):
                shown = "/".join(_path_text(_flat(a, aliases)) for a in node.args).replace(_HOLE, "<expr>")[:90]
                hits.append((node.lineno, f"blend_source(...) arguments do not start at art/blend: {shown!r}"))
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and _ART_BLEND_TEXT.search(node.value):
            reads = True
        segments = _segments(node, aliases)
        if segments and _ART_BLEND_PATH.search(_path_text(segments)):
            constructions.append((node, segments))
    # Judge the outermost construction only: a join's literal segment is part of the join.
    inner = set()
    for node, _ in constructions:
        inner.update(id(sub) for sub in ast.walk(node) if sub is not node)
    for node, segments in constructions:
        reads = True
        if id(node) in inner or _construction_ok(node, segments, ctx):
            continue
        shown = _path_text(segments).replace(_HOLE, "<expr>")[:90]
        hits.append((node.lineno, f"art/blend path built without blend_source(...): {shown!r}"))
    if reads and not calls:
        hits.append((1, "reads art/blend but never calls blend_source or blend_source_root"))
    return hits, reads


#: For a file Python cannot parse: a quoted art/blend path, or "art", "blend" as join or `/`
#: segments, in a line that is not a comment, with no call of the helper anywhere in the text.
_BLEND_FALLBACK = (
    re.compile(r"""['"](?:[^'"\n]*[/\\])?art[/\\]blend(?:[/\\'"])"""),
    re.compile(r"""['"]art['"]\s*[,/]\s*['"]blend['"]"""),
)
_HELPER_CALL_TEXT = re.compile(r"\bblend_source(?:_root)?\s*\(")


def _blend_read_text(text):
    lines = [
        (n, line)
        for n, line in enumerate(text.splitlines(), 1)
        if not line.lstrip().startswith("#") and any(rx.search(line) for rx in _BLEND_FALLBACK)
    ]
    if not lines or _HELPER_CALL_TEXT.search(text):
        return [], bool(lines)
    n, line = lines[0]
    return [(n, f"(unparsed file) art/blend without the helper: {line.strip()[:70]!r}")], True


def _blend_read(text, name):
    try:
        return _blend_read_ast(ast.parse(text, name))
    except SyntaxError:
        return _blend_read_text(text)


def reads_art_blend(text, name="<fixture>"):
    """Whether one file reads art/blend at all (documentation and comments aside)."""
    return _blend_read(text, name)[1]


def scan_blend_source(text, name="<fixture>"):
    """Every place one file reads art/blend without the helper, as `name:line: what` strings."""
    hits, _ = _blend_read(text, name)
    return [f"{name}:{line}: {what}" for line, what in sorted(set(hits))]


#: The text prefilter (devops on PR 2476: the guard went from about 1.3 s to 5.7 s, most of it parsing files that cannot read
#: art/blend). Every hit above needs a string that names art/blend: "art/blend" (or art\blend) itself, or an "art" segment
#: ending in a quote AND a "blend" segment starting after a quote, a slash or a backslash. A file with neither cannot be hit,
#: so it is not parsed. A variable holding "art" or "blend" is already a known gap of the rule, not a new one here.
_MAY_READ_WHOLE = re.compile(r"art[/\\]blend")
_MAY_READ_ART = re.compile(r"""art["']""")
_MAY_READ_BLEND = re.compile(r"""["'/\\]blend""")


def may_read_art_blend(text):
    """False only for a text no rule above could hit (the prefilter, never the judgement)."""
    return bool(_MAY_READ_WHOLE.search(text) or (_MAY_READ_ART.search(text) and _MAY_READ_BLEND.search(text)))


def scan_blend_tree(root, files, allowed=ALLOWED_BLEND_READERS):
    """Every hit in `files` (paths relative to `root`), skipping only the `allowed` ones, and parsing only the files the
    prefilter lets through."""
    hits = []
    for rel in files:
        if rel in allowed:
            continue
        with open(os.path.join(root, rel), encoding="utf-8") as fh:
            text = fh.read()
        if may_read_art_blend(text):
            hits.extend(scan_blend_source(text, rel))
    return hits


class BlendScannerFixtures(unittest.TestCase):
    """The art/blend rule on literal inputs (GH-2470): each way to skip the helper, and the
    helper-going shapes the converted tree uses."""

    _H = "import os\nfrom blend_source_root import blend_source\nKEPT = blend_source('art', 'blend', 'kept')\n"
    RED = {
        # A file that never calls the helper.
        "join from REPO": 'import os\nSRC = os.path.join(REPO, "art", "blend", "KDF")\n',
        "helper imported, never called": 'from blend_source_root import blend_source\nSRC = os.path.join(REPO, "art", "blend")\n',
        "a local blend_source is not the helper": (
            "import os\ndef blend_source(*p):\n    return os.path.join(REPO, *p)\nSRC = blend_source('art', 'blend', 'x')\n"
        ),
        "prose mention, no helper": 'MSG = "the sources under art/blend/ are local"\n',
        # A file that calls the helper once and builds a second path without it.
        "dropped helper beside a kept one": _H + 'SRC = os.path.join(REPO, "art", "blend", "KDF", "x")\n',
        "posixpath.join": _H + 'import posixpath\nSRC = posixpath.join(REPO, "art", "blend")\n',
        "Path / chain": _H + 'from pathlib import Path\nSRC = Path(REPO) / "art" / "blend" / "x"\n',
        "Path(...) args": _H + 'from pathlib import Path\nSRC = Path(REPO, "art", "blend")\n',
        "joinpath": _H + 'from pathlib import Path\nSRC = Path(REPO).joinpath("art", "blend", "x")\n',
        "str join of a list": _H + 'SRC = "/".join([REPO, "art", "blend", "x"])\n',
        "one literal segment": _H + 'SRC = os.path.join(REPO, "art/blend", "x")\n',
        "split literal segment": _H + 'SRC = os.path.join(REPO, "art", "blend/KDF")\n',
        "nested join": _H + 'SRC = os.path.join(os.path.join(REPO, "art"), "blend")\n',
        "absolute literal": _H + 'SRC = REPO + "/art/blend/KDF/x.blend"\n',
        "f-string": _H + 'SRC = f"{REPO}/art/blend/KDF"\n',
        "relative literal opened directly": _H + 'open("art/blend/KDF/x.blend")\n',
        "relative name never fed to blend_source": _H + 'REL = os.path.join("art", "blend", "x")\nSRC = os.path.join(REPO, REL)\n',
        "root name not only from the helper": (
            _H + "from blend_source_root import blend_source_root\nROOT = blend_source_root()\nROOT = REPO\n"
            'SRC = os.path.join(ROOT, "art", "blend")\n'
        ),
        # An absolute root smuggled THROUGH the helper: os.path.join drops the root at it.
        "helper given a join rooted at REPO": _H + 'SRC = blend_source(os.path.join(REPO, "art", "blend", "x"))\n',
        "helper given REPO first": _H + 'SRC = blend_source(REPO, "art", "blend")\n',
        "helper given an f-string from REPO": _H + 'SRC = blend_source(f"{REPO}/art/blend")\n',
        "helper given REPO + a literal": _H + 'SRC = blend_source(REPO + "/art/blend")\n',
        "relative name fed after REPO": _H + 'REL = os.path.join("art", "blend", "x")\nSRC = blend_source(REPO, REL)\n',
        "os.sep.join": _H + 'SRC = os.sep.join([REPO, "art", "blend"])\n',
        "os.path.sep.join": _H + 'SRC = os.path.sep.join((REPO, "art", "blend"))\n',
        # The root name rebound by something other than a plain assignment.
        "root name rebound by a for loop": (
            _H + "from blend_source_root import blend_source_root\nROOT = blend_source_root()\n"
            'for ROOT in (REPO,):\n    pass\nSRC = os.path.join(ROOT, "art", "blend")\n'
        ),
        "root name rebound by a tuple unpack": (
            _H + "from blend_source_root import blend_source_root\nROOT = blend_source_root()\n"
            'ROOT, X = REPO, 1\nSRC = os.path.join(ROOT, "art", "blend")\n'
        ),
        "root name is a parameter": (
            _H + "from blend_source_root import blend_source_root\nROOT = blend_source_root()\n"
            'def f(ROOT):\n    return os.path.join(ROOT, "art", "blend")\n'
        ),
        # Calls that are not the helper.
        "local def shadows the imported helper": (
            "import os\nfrom blend_source_root import blend_source\ndef blend_source(*p):\n"
            "    return os.path.join(REPO, *p)\nSRC = blend_source('art', 'blend', 'x')\n"
        ),
        "blend_source from another module": "from other_paths import blend_source\nSRC = blend_source('art', 'blend', 'x')\n",
        "blend_source on another module": "import other_paths as mod\nSRC = mod.blend_source('art', 'blend', 'x')\n",
        "require_blend_source is not the helper": (
            "from blend_source_root import require_blend_source\nSRC = require_blend_source(SRC_DIR)\n"
            "DOC = 'the sources under art/blend/ are local'\n"
        ),
        "unparsable file, join": 'prose that is not python\nSRC = os.path.join(REPO, "art", "blend")\n',
        "unparsable file, literal": 'prose that is not python\nSRC = REPO + "/art/blend/KDF"\n',
    }
    GREEN = {
        "blend_source args": "from blend_source_root import blend_source\nSRC = blend_source('art', 'blend', 'KDF', 'building 3 ')\n",
        "module import": "import blend_source_root as bsr\nSRC = bsr.blend_source('art', 'blend', 'x')\n",
        "aliased import": "from blend_source_root import blend_source as bs\nSRC = bs('art', 'blend', 'x')\n",
        "join inside blend_source": "import os\nfrom blend_source_root import blend_source\nSRC = blend_source(os.path.join('art', 'blend'), 'x')\n",
        "relative name fed to blend_source": (
            "import os\nfrom blend_source_root import blend_source\nREL = os.path.join('art', 'blend', 'x')\nSRC = blend_source(REL)\n"
        ),
        "relative name fed in a function": (
            "import os\nfrom blend_source_root import blend_source\nSRC_DIR = os.path.join('art', 'blend', 'KDF')\n"
            "def f(name):\n    return blend_source(SRC_DIR, name)\n"
        ),
        "root from blend_source_root": (
            "import os\nfrom blend_source_root import blend_source_root\nROOT = blend_source_root()\n"
            "SRC = os.path.join(ROOT, 'art', 'blend', 'x')\n"
        ),
        "root call inline": "import os\nfrom blend_source_root import blend_source_root\nSRC = os.path.join(blend_source_root(), 'art', 'blend')\n",
        "root from a walrus": (
            "import os\nfrom blend_source_root import blend_source_root\nif (ROOT := blend_source_root()):\n"
            "    SRC = os.path.join(ROOT, 'art', 'blend')\n"
        ),
        "root + a literal": "from blend_source_root import blend_source_root\nSRC = blend_source_root() + '/art/blend/x'\n",
        "docstrings and comments": '"""Reads art/blend/KDF/x."""\n# os.path.join(REPO, "art", "blend")\ndef f():\n    """art/blend/x"""\nX = 1\n"""art/blend/KDF/x is local"""\n',
        "other art directories": "import os\nA = os.path.join(REPO, 'art', 'meshes')\nB = 'art/blender/x'\nC = 'part/blend/x'\n",
        "unparsable file with the helper": "prose that is not python\nSRC = blend_source('art', 'blend')\n",
        "unparsable file, comment": "prose that is not python\n# SRC = os.path.join(REPO, 'art', 'blend')\n",
    }

    def test_each_shape_is_caught(self):
        for label, text in self.RED.items():
            with self.subTest(label):
                self.assertTrue(scan_blend_source(text, label), f"guard missed: {label}")

    def test_helper_shapes_are_quiet(self):
        for label, text in self.GREEN.items():
            with self.subTest(label):
                self.assertEqual(scan_blend_source(text, label), [])

    def test_reads_is_seen_on_every_fixture_that_names_art_blend(self):
        # The quiet fixtures that do read art/blend are quiet because they use the helper, not
        # because the guard looked away: `reads_art_blend` still sees them.
        for label in ("blend_source args", "relative name fed to blend_source", "root from blend_source_root"):
            with self.subTest(label):
                self.assertTrue(reads_art_blend(self.GREEN[label], label))
        for label in ("docstrings and comments", "other art directories"):
            with self.subTest(label):
                self.assertFalse(reads_art_blend(self.GREEN[label], label))

    def test_the_prefilter_lets_every_red_shape_through(self):
        # The tree loop parses only what `may_read_art_blend` passes: a red shape it dropped would go quiet on the real tree
        # while every fixture above still went red through `scan_blend_source`.
        for label, text in self.RED.items():
            with self.subTest(label):
                self.assertTrue(may_read_art_blend(text), f"prefilter hides: {label}")

    def test_the_prefilter_skips_what_cannot_read_art_blend(self):
        # It must actually filter (the point is the cost): Blender files, other art folders, a bare "art" or "blend".
        for text in (
            "import bpy\nbpy.ops.wm.open_mainfile(filepath=name + '.blend')\n",
            "import os\nA = os.path.join(REPO, 'art', 'meshes')\n",
            "BLEND_MODE = 'blend'\nPARTS = 3\n",
        ):
            with self.subTest(text):
                self.assertFalse(may_read_art_blend(text))


class BlendTreeLoop(unittest.TestCase):
    """`scan_blend_tree`, the loop the real check runs, over a temp-dir tree with known contents."""

    def test_reports_every_bad_file_and_only_skips_the_allowed_one(self):
        files = {
            "tools/clean.py": "from blend_source_root import blend_source\nSRC = blend_source('art', 'blend', 'x')\n",
            "tools/bad_top.py": "import os\nSRC = os.path.join(REPO, 'art', 'blend', 'x')\n",
            "tools/sub/bad_nested.py": (
                "import os\nfrom blend_source_root import blend_source\nA = blend_source('art', 'blend', 'a')\n"
                "B = os.path.join(REPO, 'art', 'blend', 'b')\n"
            ),
            "tools/allowed.py": "SRC = REPO + '/art/blend/x'\n",
        }
        with tempfile.TemporaryDirectory() as tmp:
            for rel, text in files.items():
                os.makedirs(os.path.dirname(os.path.join(tmp, rel)), exist_ok=True)
                with open(os.path.join(tmp, rel), "w", encoding="utf-8") as fh:
                    fh.write(text)
            hits = scan_blend_tree(tmp, sorted(files), allowed={"tools/allowed.py": "fixture"})
        self.assertEqual(
            sorted({h.split(":")[0] for h in hits}), ["tools/bad_top.py", "tools/sub/bad_nested.py"], "\n".join(hits)
        )


#: Files that read art/blend today, through the helper: the guard must SEE each as a reader, so
#: a rule that goes blind reads as red here and not as a quiet tree. One of each shape.
MUST_READ_ART_BLEND = (
    "tools/import_meshy_soldier.py",
    "tools/import_meshy_soldier_irregular.py",
    "tools/import_meshy_civilians.py",
    "tools/units/import_meshy_rpg_team.py",
    "tools/import_meshy_yahalom.py",
    "tools/export_meshy_sniper.py",  # blend_source("art", "blend", ...)
    "tools/vehicles/export_meshy_d9.py",  # REL = os.path.join("art", "blend", ...); blend_source(REL)
    "tools/export_mesh_vfx.py",  # os.path.join(blend_source_root(), "art", "blend", ...)
)


class TrackedToolsReadArtBlendThroughTheHelper(unittest.TestCase):
    def test_every_tracked_reader_calls_the_helper(self):
        files = tracked_tool_sources()
        for must in MUST_LIST:
            self.assertIn(must, files, f"git ls-files missed {must}: the walk itself is broken")
        self.assertGreaterEqual(len(files), MIN_TRACKED_TOOLS, "git ls-files found too few tools")
        for allowed in ALLOWED_BLEND_READERS:
            self.assertTrue(os.path.isfile(os.path.join(REPO, allowed)), f"allow-list names no file: {allowed}")
        for reader in MUST_READ_ART_BLEND:
            self.assertIn(reader, files)
            with open(os.path.join(REPO, reader), encoding="utf-8") as fh:
                self.assertTrue(reads_art_blend(fh.read(), reader), f"the guard no longer sees {reader} read art/blend")
        hits = scan_blend_tree(REPO, files)
        self.assertEqual(
            hits,
            [],
            "tracked tools that build an art/blend path without tools/blend_source_root.py: build it with "
            'blend_source("art", "blend", ...). This guard checks how the path is BUILT, not how it is opened; '
            "opening it through require_blend_source is the convention (a missing source then names the variable), "
            "unchecked here:\n  " + "\n  ".join(hits),
        )


YAHALOM = "tools/import_meshy_yahalom.py"
#: Where the Yahalom delivery sat under the root before GH-2470, as literals.
YAHALOM_PARTS = (
    "art", "blend", "KDF", "Yaalom", "Meshy_AI_combat_engineer_soldi_biped", "Meshy_AI_combat_engineer_soldi_biped",
)


def _yahalom_resolver():
    """`yahalom_src_dir`, compiled alone out of the importer: the script imports bpy at the top,
    so it cannot be imported here. The function may use only `os` and the real helper."""
    with open(os.path.join(REPO, YAHALOM), encoding="utf-8") as fh:
        tree = ast.parse(fh.read(), YAHALOM)
    found = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "yahalom_src_dir"]
    if len(found) != 1:
        raise AssertionError(f"{YAHALOM} must define yahalom_src_dir once at module level, found {len(found)}")
    namespace = {"os": os, "blend_source": bsr.blend_source}
    exec(compile(ast.Module(body=found, type_ignores=[]), YAHALOM, "exec"), namespace)
    return namespace["yahalom_src_dir"]


class YahalomSource(unittest.TestCase):
    """RL_YAHALOM_SRC, when set, wins over RL_BLEND_SOURCE_ROOT, verbatim; else the helper decides."""

    def test_override_wins_over_the_root(self):
        resolve = _yahalom_resolver()
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(resolve({"RL_YAHALOM_SRC": "/some/delivery", VAR: tmp}), "/some/delivery")
            self.assertEqual(resolve({"RL_YAHALOM_SRC": "rel/delivery"}), "rel/delivery")
            # Set but empty still wins, exactly as `os.environ.get("RL_YAHALOM_SRC", default)` did.
            self.assertEqual(resolve({"RL_YAHALOM_SRC": "", VAR: tmp}), "")

    def test_the_script_takes_its_source_from_the_resolver(self):
        # The resolver tests above are only about the script if the script USES the resolver:
        # exactly one module-level SRC_DIR, assigned from a bare `yahalom_src_dir()`.
        with open(os.path.join(REPO, YAHALOM), encoding="utf-8") as fh:
            tree = ast.parse(fh.read(), YAHALOM)
        values = [
            node.value
            for node in tree.body
            if isinstance(node, (ast.Assign, ast.AnnAssign))
            for target in (node.targets if isinstance(node, ast.Assign) else [node.target])
            if isinstance(target, ast.Name) and target.id == "SRC_DIR"
        ]
        self.assertEqual(len(values), 1, f"{YAHALOM} must assign SRC_DIR once at module level")
        value = values[0]
        self.assertTrue(
            isinstance(value, ast.Call)
            and isinstance(value.func, ast.Name)
            and value.func.id == "yahalom_src_dir"
            and not value.args
            and not value.keywords,
            f"{YAHALOM}: SRC_DIR must be yahalom_src_dir(), found {ast.dump(value)[:120]}",
        )

    def test_unset_override_reads_under_the_root(self):
        resolve = _yahalom_resolver()
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(resolve({VAR: tmp}), os.path.join(os.path.abspath(tmp), *YAHALOM_PARTS))
        self.assertEqual(resolve({}), os.path.join(REPO, *YAHALOM_PARTS))

    def test_reads_the_process_environment_by_default(self):
        resolve = _yahalom_resolver()
        with tempfile.TemporaryDirectory() as tmp:
            env = {k: v for k, v in os.environ.items() if k not in (VAR, "RL_YAHALOM_SRC")}
            with mock.patch.dict(os.environ, dict(env, **{VAR: tmp}), clear=True):
                self.assertEqual(resolve(), os.path.join(os.path.abspath(tmp), *YAHALOM_PARTS))
            with mock.patch.dict(os.environ, dict(env, **{VAR: tmp, "RL_YAHALOM_SRC": "/d"}), clear=True):
                self.assertEqual(resolve(), "/d")


if __name__ == "__main__":
    unittest.main()
