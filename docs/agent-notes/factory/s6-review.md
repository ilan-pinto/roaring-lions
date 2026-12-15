# S6 Review playbook

Station purpose: the steward reviews for correctness and the exclusion list, and labels green PRs; only the gatekeeper merges.

## Entries

- 2026-11-25 · PR 1755 · A HOLD FOR LEAD or NEXT RELEASE marker can sit mid-title and in any case; match it anywhere, without case.
- 2026-11-25 · PR 1755 · Trust a marker comment only from the app's own login, not from any bot: a later comment from another bot or a person must not move the approved sha.
- 2026-11-25 · PR 1755 · A script that reads a label's applier must fail closed when it cannot read it: sim-guard:approved counts only when an approver applied it.
