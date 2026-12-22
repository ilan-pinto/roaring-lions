# S4 Build playbook

Station purpose: implement one slice on its lane (or a brief's bundle of related slices, one PR each; the lead, 15 Dec), small and tested, with a falsification for each new check.

## Entries

- 2026-11-25 · PR 1755 · Never build a command line by joining a path into a shell string: tests:colocated now carries argv and spawns with no shell, after a path containing a command substitution ran.
- 2026-11-25 · PR 1755 · A listing that reads only the first page misses what sits on page 2: ci-watch read 100 comments and posted a duplicate plan; page every list, and stop paging on a stated condition.
- 2026-11-25 · PR 1755 · A git helper that ignores a non-zero exit fails open: verify passed on an unresolvable base. Throw on a non-zero exit, and check the base resolves before diffing.
