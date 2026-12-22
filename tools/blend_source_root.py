"""Where the git-ignored `.blend` sources live (GH-2449).

`art/blend/` is in `.gitignore`: the Meshy sources are too large for git and
sit only in whichever checkout a person copied them into. Every exporter that
reads one resolves it through this module, so no script names anybody's home
directory:

    RL_BLEND_SOURCE_ROOT set    -> that directory (`~` expanded, made absolute)
    RL_BLEND_SOURCE_ROOT unset  -> this repository's own root

Each script keeps its own layout UNDER the root (`art/blend/enemy/clinic/...`),
so pointing the variable at an older checkout reads exactly the paths the
scripts used to hard-code. A source that is not there exits naming the path it
tried and the variable to set, never a guess at another directory.

Standard library only: it is imported inside Blender's bundled Python. A
script under `tools/` puts `tools/` on `sys.path` (most already do, for
`dimetric`) and then `from blend_source_root import blend_source,
require_blend_source`.
"""
import os

ENV_VAR = "RL_BLEND_SOURCE_ROOT"

#: This file is `tools/blend_source_root.py`, so the repository root is one up.
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def blend_source_root(environ=None):
    """The directory the `.blend` sources are read from."""
    env = os.environ if environ is None else environ
    value = env.get(ENV_VAR, "")
    if value:
        return os.path.abspath(os.path.expanduser(value))
    return REPO_ROOT


def blend_source(*parts, environ=None):
    """`parts` joined under the source root, e.g. `blend_source("art", "blend", "KDF")`."""
    return os.path.join(blend_source_root(environ), *parts)


def missing_source_message(path, environ=None):
    env = os.environ if environ is None else environ
    now = f"{ENV_VAR}={env[ENV_VAR]}" if env.get(ENV_VAR) else f"{ENV_VAR} is unset, so the root is this repository"
    return (
        f"blend source not found: {path}\n"
        f"  The .blend sources under art/blend/ are git-ignored. Set {ENV_VAR} to the checkout\n"
        f"  that holds them ({now})."
    )


def require_blend_source(path, environ=None):
    """`path` if it exists, else exit with `missing_source_message`."""
    if not os.path.exists(path):
        raise SystemExit(missing_source_message(path, environ))
    return path
