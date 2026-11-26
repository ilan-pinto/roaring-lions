# S7 Merge train playbook

Station purpose: land a declared stack as one PR into dev, with the gatekeeper as the only merger into dev.

## Entries

- 2026-11-25 · PR 1755 · An approval must not outlive a push: merge only on the labeled event, at the sha that event carries, with expectedHeadOid set, and unlabel on any new commit.
- 2026-11-25 · PR 1755 · Who may approve is a list, and an empty list fails closed (FACTORY_APPROVERS); the author-versus-approver gap while agents act as the lead is a stated caveat, not a solved problem.
