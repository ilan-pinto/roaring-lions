#!/usr/bin/env bash
# GH-1996 (M8, part of GH-974): put the staged map redos into a SCRATCH worktree for a measurement, and put them back.
# Nothing here touches the checkout you run it from, and nothing is committed from the scratch tree.
#
#   tools/maps/staged-scratch.sh setup    <scratch-dir> [ref]   a detached worktree at ref (default origin/dev), pnpm install,
#                                                               each shipped file saved with cp, then each staged file copied over it
#   tools/maps/staged-scratch.sh restore  <scratch-dir>         the saved originals copied back; then `git status --porcelain -uall`
#                                                               must be empty, or it exits 1 and lists what is left
#   tools/maps/staged-scratch.sh teardown <scratch-dir>         restore, then remove the worktree
#
# The redos and where each staged file lands (docs/campaign/staged_maps/<redo>/):
#   map.json    -> data/maps/<id>.json
#   versus.json -> data/versus/<id>.json
#   modes.json  -> data/versus/modes/<id>.json   (Wadi Tarfan (large)'s redo has none: its shipped modes file stays)
# Every staged file's own `id` names the shipped map, so a plain copy is right.
#
# The originals go to <scratch-dir>.originals, OUTSIDE the tree, so the porcelain check never sees them. They are copied
# back with cp, never with `git checkout <file>`. Write every measurement's output OUTSIDE the scratch tree too (--out=...),
# or the porcelain check fails on it, as it should.
set -euo pipefail

REDOS=("rujm_sawda_redo:rujm_sawda" "milh_flats_l_redo:milh_flats_l" "wadi_tarfan_l_redo:wadi_tarfan_l")
KINDS=(map versus modes)

target() { # kind id
  case "$1" in
    map) echo "data/maps/$2.json" ;;
    versus) echo "data/versus/$2.json" ;;
    modes) echo "data/versus/modes/$2.json" ;;
  esac
}

sha() { shasum -a 256 "$1" | cut -c1-12; }

usage() {
  sed -n '2,12p' "$0" >&2
  exit 2
}

[ $# -ge 2 ] || usage
cmd="$1"
scratch="$2"
originals="${scratch%/}.originals"

setup() {
  local ref="${1:-origin/dev}"
  if [ -e "$scratch" ] || [ -e "$originals" ]; then
    echo "staged-scratch: $scratch or $originals already exists; restore or remove it first" >&2
    exit 1
  fi
  git fetch -q origin
  git worktree add -q --detach "$scratch" "$ref"
  echo "scratch tree: $scratch at $(git -C "$scratch" rev-parse --short HEAD) ($ref)"
  (cd "$scratch" && pnpm install --frozen-lockfile --prefer-offline > /dev/null)
  mkdir -p "$originals"
  local pair redo id kind src dst copied=0
  for pair in "${REDOS[@]}"; do
    redo="${pair%%:*}"
    id="${pair##*:}"
    for kind in "${KINDS[@]}"; do
      src="$scratch/docs/campaign/staged_maps/$redo/$kind.json"
      [ -f "$src" ] || continue
      dst="$(target "$kind" "$id")"
      if [ ! -f "$scratch/$dst" ]; then
        echo "staged-scratch: $dst does not exist on $ref; refusing to add a file the restore could not take back" >&2
        exit 1
      fi
      mkdir -p "$originals/$(dirname "$dst")"
      cp "$scratch/$dst" "$originals/$dst"
      cp "$src" "$scratch/$dst"
      echo "  $dst  shipped $(sha "$originals/$dst") -> staged $(sha "$scratch/$dst")"
      copied=$((copied + 1))
    done
  done
  echo "copied $copied staged file(s); originals saved in $originals"
  git -C "$scratch" status --porcelain -uall
}

restore() {
  if [ ! -d "$originals" ]; then
    echo "staged-scratch: no saved originals at $originals" >&2
    exit 1
  fi
  local f rel n=0
  while IFS= read -r f; do
    rel="${f#"$originals"/}"
    cp "$f" "$scratch/$rel"
    n=$((n + 1))
  done < <(find "$originals" -type f)
  rm -rf "$originals"
  echo "restored $n file(s)"
  local left
  left="$(git -C "$scratch" status --porcelain -uall)"
  if [ -n "$left" ]; then
    echo "staged-scratch: the scratch tree is NOT clean after the restore:" >&2
    echo "$left" >&2
    exit 1
  fi
  echo "git status --porcelain -uall: empty"
}

case "$cmd" in
  setup) setup "${3:-}" ;;
  restore) restore ;;
  teardown)
    # Restore if the originals are still out; either way the tree must be clean before it goes.
    if [ -d "$originals" ]; then
      restore
    elif [ -n "$(git -C "$scratch" status --porcelain -uall)" ]; then
      echo "staged-scratch: the scratch tree is not clean; not removing it:" >&2
      git -C "$scratch" status --porcelain -uall >&2
      exit 1
    fi
    git worktree remove "$scratch"
    echo "removed $scratch"
    ;;
  *) usage ;;
esac
