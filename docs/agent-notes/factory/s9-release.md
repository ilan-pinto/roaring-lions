# S9 Release playbook

Station purpose: fold per-PR release-note fragments into one version, cut it, and keep every version string aligned.

## Entries

- 2026-11-25 · PR 1755 · The cut wrote through a symlinked v<X>.json before refusing; run the symlink check before any write, in the cut and in validate:data and decide_version.
- 2026-11-25 · PR 1755 · A pin that greps ci.yml for a line must require an ACTIVE line: a commented-out git add of next.d satisfied the old pin.
- 2026-11-25 · PR 1755 · Read tags from git ls-remote with the peeled form, and treat a failed read as not checked, never as a missing tag.
