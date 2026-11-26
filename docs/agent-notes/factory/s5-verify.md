# S5 Verify playbook

Station purpose: one local command proves the slice before it is pushed; CI is the second look, not the first.

## Entries

- 2026-11-25 · PR 1755 · vitest does not typecheck: run pnpm typecheck before pushing (verify.d.mts lacked the skills field, and the gates job failed on a test vitest had passed).
- 2026-11-25 · PR 1755 · vitest does not lint either: run pnpm lint before pushing (eslint refused `any` in two .d.mts files and a test, and a regex of literal spaces); type a declaration with generics, not `any`.
- 2026-11-25 · PR 1755 · A count that includes superseded runs reads high: the weekly report counted 245 stuck runs that a newer run of the same branch had replaced.
