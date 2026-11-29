# S2 Design playbook

Station purpose: write the spec and plan for a slice, with rulings the lead has made quoted, not paraphrased.

## Entries

- 2026-11-25 · PR 1755 · A design that posts a number to a public issue publishes it: the usage reading was ruled to be posted to the board issue, then ruled private; pace.mjs takes it as an argument and prints only the decision.
- 2026-11-25 · PR 1755 · A design that runs on a schedule runs the default branch's copy of a workflow, not the PR's; say so in the design, so nobody tests a scheduled job from a branch and believes it.
