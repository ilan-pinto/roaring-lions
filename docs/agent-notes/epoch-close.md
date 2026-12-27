# `pnpm epoch:close`: a batch's bookkeeping, in order (GH-3008)

A batch of sim changes that moves the snapshot schema, the shipped play or the credit ladder ends with the same five edits. The epoch 11
rehearsal (GH-3008) did them by hand at every merge and got the order or a literal wrong each time. One command now does them, and
refuses the parts that are a person's.

```bash
pnpm epoch:close -- --why="GH-9 appended row demoMode; the epoch moves because saves made before it are refused" --epoch=11
```

Optional: `--base=<ref>` (default `origin/dev`), `--ack-golden=<PIN>,...`, `--playtest-log=<file>` (read a finished log instead of running
`pnpm playtest`, about 22 minutes), `--baseline-playtest=<file>` (a log of the base, so the credit movers are named), `--fixture-tag=<tag>`
(default `e<epoch>`), `--check` (everything but the writes). Exit 0 done, 2 usage, 3 a refusal (nothing written), 4 written but a check it
fed is still red.

## Order, and why

| # | Step | Reads from | Writes |
|---|---|---|---|
| 0 | refuse a dirty tree (`git status --porcelain -uall`) | git | nothing |
| 1 | refuse a golden pin that differs from the base, or is red | `determinism.test.ts` against `git merge-base <base> HEAD`; a run of the three determinism specs | nothing |
| 2 | refuse a playtest gate that moved; keep the credit ladder | `pnpm playtest` or `--playtest-log` | nothing |
| 3 | re-make the old-save pair under the current build | the README's own recipe, run in process | `tools/src/fixtures/old-mission-saves/<tag>.<mission>.json`, its README |
| 4 | move the snapshot witness's bytes pin | the witness spec's own failure | `snapshot-witness.test.ts` (a `// Was <old>` line and the literal) |
| 5 | move the runtime-digest literals | the failures of `runtime_digest_shipped.test.ts` and `officer_save.test.ts` | their `DIGEST_*` constants and the officer literal |
| 6 | move the credit constants and every literal tied to them | the playtest's ladder | `LADDER_CREDITS`, `CAMPAIGN_CREDITS`, and the derived literals of `creditSites` |
| 7 | the epoch record and its history line, fingerprint LAST | `sim_epoch.test.ts`'s own failure at fingerprint 0 | `sim-epoch.ts` |

The fingerprint folds the golden pins, the tuning exports and the shipped content, so it must follow every other edit; the tool reads it off
the gate (the test is the definition) and never recomputes it. A pin the tool learns from a gate is only ever the number that gate says it
read: a failure that is not an `expected A to be B` assertion (a thrown error, a deep-equality) is never learned from.

## What it refuses, and why that is the line

- **A dirty tree.** It writes over files it owns.
- **A golden pin.** `determinism.test.ts`'s pins say "the behaviour changed deliberately" (CLAUDE.md). A person moves one, with the history
  line that says why. A pin that differs from the base is refused unless named (`--ack-golden=NAME`); a red one is always refused.
  With no base to compare against (`--base` not a ref) it cannot say "none moved", so it stops.
- **A playtest gate.** A mission that lost a seed, a star count, a ceiling. The tool writes the credit LADDER (the honest total of what the
  missions pay) and nothing a gate decides. The three lines that only restate a stale ladder constant are the tool's to fix, and only when
  their `got` is the log's own total; any other non-`report-only` `FAILED` line stops it.
- **A registry that has drifted.** Every derived credit literal is matched by exact text and count (`creditSites`), and every digest
  literal by site (`digestSites` in `epoch-close.ts`). One that matches the wrong number of times, or a digest nobody registered, stops it
  before a write. `epoch-close.test.ts` applies the registry to this very tree, so a file that drifts turns that test red the day it drifts.

## What it prints

Old and new for each value, and what moved it: the snapshot rows a diff against the base added (the pair and the witness pin), the runtime row
kinds added (the digests), the missions whose pay moved (the ladder, with `--baseline-playtest`), and which fingerprint inputs changed
against the base (golden pins, `tuning.ts`, shipped content). Where the tool cannot attribute a move it says so.

## What it does not do

It does not run `pnpm playtest` twice: after it writes the constants, the playtest's own "credits" lines are checked against them once more
by CI, and the tool prints that reminder. It does not edit the prose of any history comment but its own. It does not decide whether the
epoch moves: `--epoch` is the person's word (the lead's rulings D1 and D2 in GH-3008).
