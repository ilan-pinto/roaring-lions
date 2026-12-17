# Holding main green (GH-1409)

`main` is production and moves only by the weekly promotion PR from `dev` (CONTRIBUTING.md, "The pipeline"). A promotion lands on whatever `main`
already is, so `main` must be green before it moves again. This is the whole rule; the rest is how it is reported.

## The rule

- **A red `ci` run on `main` is fixed before the next promotion is merged.** The fix is an ordinary PR into `dev` (or a revert of the change that
  broke it), then a promotion that carries it. Nothing lands on `main` any other way.
- **Report, not gate.** Nothing in CI blocks the merge button. The lead reads the report and decides; the line below makes the state impossible to
  miss, and the lead's ruling on blocking merges (if any) is theirs to write down here.

## The report

1. **The promotion PR's body** (`promotion-pr` workflow, `mainLine` in `tools/ci/promotion-pr.mjs`) carries one line under the dev CI line:
   - `**Main CI:** green.` only when the newest `ci` push run on `main` finished `success`;
   - `**Main CI: NOT GREEN.**` for `failure`, `timed_out`, `cancelled` or a finished run with no conclusion, with the conclusion, the sha and the run link;
   - `**Main CI:** the newest ... is **in_progress** (not finished)` while it runs: wait for it;
   - `**Main CI:** unknown.` when the read failed. Never rounded to green.
   The workflow reads the run with `gh api .../ci.yml/runs?branch=main&event=push&per_page=1`. A promotion PR opened with `GITHUB_TOKEN` has no `ci` run
   of its own (the body says so), so this line, and the dev line above it, are the only CI evidence on the PR.
2. **The share of red runs on `main`**: `npx tsx tools/src/ci/main-red-share.ts [--days=7]` prints one line (red of finished `ci` push runs, target under
   3%). Quote it on the promotion PR and hand it to the factory manager for the weekly metrics (the ledger line in `docs/HANDOVER.md` is retired, GH-1823). It reads `gh api`, writes nothing and gates nothing.

## Production deploy steps

Some changes need a person to do something in production around the promotion that no workflow does: apply a D1 migration before the deploy, open
a flag after it. The lead ruled on 23 Nov 2026 (GH-1680, the credits stack merging into `dev` with its migration 0005 moved to the promotion) that
these must be impossible to miss.

- **Where they live:** `data/release/deploy-steps.json` on `dev` (schema `data/schemas/deploy_steps.schema.json`, checked by `pnpm validate:data`),
  a `steps` list of `{ "id", "issue", "text" }`. `text` is one line of Markdown that says what to do, in order.
- **What the promotion PR shows:** `deployStepsSection` in `tools/ci/promotion-pr.mjs` renders **Deploy steps, do these first:** as the FIRST thing
  in the body, above the summary, the CI lines, the notes line and the changelog, with one `- [ ] **GH-NNN:** <text>` box per step. No file, or an
  empty list, renders nothing. A file that does not parse (or has no `steps` list, or a step with no `issue` or `text`) renders a **WARNING** line
  in the same place instead: read the file by hand before merging.
- **A step this deploy does not need** (a feature that ships dark, GH-687): set `"when": "deferred"` (absent means `"before-deploy"`). It renders under its own heading, **Later, when the lead chooses (not needed for this deploy):**, after the steps due first, and never under "do these first"; a heading with no steps is omitted, and an unknown `when` is listed as due first with a WARNING. Main's YAML, dev's renderer: the workflow's YAML is main's copy, but it checks out `dev` (`ref: dev`) and runs dev's `promotion-pr.mjs`, so the renderer and the file it reads are dev's, for as long as the YAML keeps `ref: dev`.
- **Adding one:** the PR that needs the step adds its entry, in the same PR, into `dev`.
- **Removing one:** once the step has been done in production, the lead or the steward deletes its entry in the next `dev` PR after that promotion.
  Leave `"steps": []` when none are pending; the file itself stays.

## When the line is red

1. Open the run it links and find the first red job. A `version` job that never ran because `gates` or `visual` was red also means **no release was cut**.
2. Look at whether the same tip was green on `dev` (the dev CI line): a red that only happens on `main` is an environment or merge-commit difference
   (the merge commit is the only thing `main` has that `dev` has not run), not a flaky test, until shown otherwise.
3. Fix on `dev`, wait for green there, and let the next promotion carry it. Re-running a red `main` run until it passes is not a fix; find the cause:
   a rerun that passes is a flake report, to be filed against the test, not a repair.

## Tests

`tools/src/ci/promotion-pr.test.ts` (`mainLine`, the body order, the CLI with and without `--ci`) and a pin that the workflow reads `branch=main`
into `main.json` and hands the body `m` from `main.json` alone (so dev's `latest.json` can never be reported as main's run). The deploy steps:
`deployStepsSection` and the body order on literal fixtures, and the CLI reading `data/release/deploy-steps.json` from the dev ref.
