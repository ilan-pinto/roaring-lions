#!/usr/bin/env bash
# GH-2760: take the runner image's Microsoft apt source out of apt's lists before a step that runs apt.
#
# The ubuntu-26.04 runner image ships a source for packages.microsoft.com (dotnet, powershell, azure-cli: already installed,
# and no Playwright dependency comes from it). On 19 Dec some of its edges answered 403 "no longer signed", and others answered
# 200 for the same file. `apt-get update` exits 100 on that 403, `playwright install --with-deps` and `install-deps` stop there,
# and visual-engines failed all three tries; its re-run passed on the same image because another edge answered.
#
# This moves every file under sources.list.d that names packages.microsoft.com, and nothing else, into sources.list.d.off/,
# printing each file and the lines in it that name that host. Every other source stays, so any other apt failure (a mirror that cannot be reached, a suite
# that is gone, a key that does not verify) still fails the step that runs apt. It fails loudly itself, and moves nothing,
# when a file that names packages.microsoft.com also names another host, or when sources.list itself names it: dropping
# such a file would drop the Ubuntu archive with it.
#
# Every match reads its whole input (`>/dev/null`, never `grep -q`): under pipefail an early `grep -q` exit can SIGPIPE the
# `grep -v` feeding it, and the pipeline then reads as no match.
#
# APT_ETC (default /etc/apt) is for its tests, tools/src/ci/apt-drop-microsoft.test.ts. sudo is used only when the directory
# is not writable (the runner user; a container runs as root).
set -euo pipefail

etc="${APT_ETC:-/etc/apt}"
parts="$etc/sources.list.d"
host='packages.microsoft.com'

if [ -f "$etc/sources.list" ] && grep -v '^[[:space:]]*#' "$etc/sources.list" | grep "$host" >/dev/null; then
  echo "apt-drop-microsoft: $etc/sources.list names $host; this script only moves files under sources.list.d" >&2
  exit 1
fi

shopt -s nullglob
found=()
for f in "$parts"/*.list "$parts"/*.sources; do
  grep -v '^[[:space:]]*#' "$f" | grep "$host" >/dev/null || continue
  others=$(grep -v '^[[:space:]]*#' "$f" | grep -oE '[a-z+]+://[^/[:space:]]+' | grep -v "://$host\$" || true)
  if [ -n "$others" ]; then
    echo "apt-drop-microsoft: $f names $host and also: $others; not moving it" >&2
    exit 1
  fi
  found+=("$f")
done

if [ ${#found[@]} -eq 0 ]; then
  echo "apt-drop-microsoft: no apt source names $host"
  exit 0
fi

sudo=sudo
[ -w "$parts" ] && sudo=
$sudo mkdir -p "$parts.off"
for f in "${found[@]}"; do
  echo "apt-drop-microsoft: moving $f out of apt's lists; the lines that name $host:"
  grep "$host" "$f" | sed 's/^/  /'
  $sudo mv "$f" "$parts.off/"
done
