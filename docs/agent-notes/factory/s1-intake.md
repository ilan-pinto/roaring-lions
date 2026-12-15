# S1 Intake playbook

Station purpose: turn a request into one triaged issue with a risk class, filed from the plan with no private detail.

## Entries

- 2026-11-25 · PR 1755 · The design doc named the PM's private plan page by its artifact id, which publishes a link-shared page; say "the plan page (private; never linked from the repo)" and let plan-to-queue refuse any link to it, artifact paths and session ids.
- 2026-11-25 · PR 1755 · plan-to-queue accepted duplicate issue numbers, newlines and comment markers inside plan strings; every free-text field is validated as one line with no marker syntax.
