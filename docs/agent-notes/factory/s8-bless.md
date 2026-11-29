# S8 Bless playbook

Station purpose: re-bless the visual baselines from CI numbers, with a human looking at the picture.

## Entries

- 2026-11-25 · PR 1755 · A guard on github.actor does not survive a re-run by someone else: the bless direct and runs guards use github.triggering_actor.
- 2026-11-25 · PR 1755 · A capture guard needs a test that runs its real script with a stub pnpm: three runs, the second differing, must exit 1.
