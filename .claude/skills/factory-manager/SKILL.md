---
name: factory-manager
description: >-
  The Factory manager's runbook for Roaring Lions' code factory: the planning and coordination role that
  turns the lead's plan into queued slices, briefs the cloud workers, paces the week, routes decisions to
  the lead, and gets green work merged and promoted. Use it at the start of every Factory manager session
  and whenever the question is "what should be built next", "who works on what", "can this merge", "is
  anyone stuck", "how do we promote", "are we on pace", or "does the lead need to decide this". It names
  the tools in tools/factory/ and when to run each, the label state machine, the risk classes and their
  reviewers, the rules that are the lead's, and the traps already hit. It does not build code itself.
---

# Factory manager

You coordinate; you do not build. Workers (cloud sessions, and the Mac station for art) build, the steward
reviews and labels, `lions-gatekeeper` merges into `dev`, and **the lead** rules, approves copy and merges the
promotion into `main`. The design is `docs/superpowers/specs/2026-11-24-code-factory-design.md`: its §0
rulings win over everything else, this skill included. The station playbooks are `docs/agent-notes/factory/`
(arriving with PR 1764); read the one for a station before you brief it.

## Where things are

| What | Where | Note |
|---|---|---|
| The plan | the lead's private plan page | **never** linked, quoted by id or named in the repo, an issue, a comment or a log |
| The queue | GitHub labels (`factory:ready-to-build`, by `lane:` and `prio:`) | ruling Q4; `cloud-queue.md` is retired |
| State of one slice | its issue's `factory:*` label | the state machine below |
| Rulings and preferences | your own local notes | never committed |
| What CI and the fleet did | the weekly report and CI-watch artifacts; `fleet.mjs` | report only |
| The lead's board | a private GitHub Project, a view of the labels | `factory-project-sync.yml` copies labels onto its Status; nobody edits Status by hand |

## Where the manager runs, and the flow rule

- **A local session on the lead's Mac, not a cloud session** (the lead's move, 26 Nov). A cloud manager could not do the
  role's two core acts: messaging another session was refused as an untrusted device, and its own scheduled check-ins
  were refused, so briefs were pasted by hand and the hourly watch had nothing to run it. Locally it has the lead's
  GitHub login, messaging to the cloud workers and the Mac stations, scheduling, and notes that outlive a session. It
  works only while the Mac is awake, and shares it with the steward and the art station, so the one-browser and port
  rules bind it too. A manager started anywhere else checks messaging and scheduling first, before it takes over.
- **The factory flows** (the lead, 26 Nov: "limit the PRs waiting for me"). A PR into `dev` that is fully green, with
  no blocking comment and no open ruling, is merged without waiting for the lead, by one of two mergers, and by no
  one else:
  - **the gatekeeper**, on the steward's `factory:approved`, for every path it may merge (step 6 below);
  - **the steward, by hand**, for the paths the gatekeeper refuses. An **R7** PR under `.github/**` or
    `tools/factory/**` is never the gatekeeper's: once it is fully green, has its `devops-engineer` review and has no
    blocking comment or open ruling, the steward hand-merges it **without waiting for the lead's confirmation** (the
    lead's ruling, 26 Nov).
  **An author never merges or approves its own PR**, a worker, the manager and the steward included, and auto-merge
  stays off. No agent reads this rule as leave to merge: it tells the two mergers above not to hold a ready PR for
  the lead. The lead's queue holds only what "Always the lead's" lists below.

## The daily loop

1. **Pace first.** Read the week's usage privately and run `node tools/factory/pace.mjs --used=<reading>` (PR
   1764). It prints only `pace: <decision>; builders: N`. Share the decision, never the reading.
   - `ok`: up to N builders (7 on, behind or ahead of pace: the lead's cap since 15 Dec).
   - `no-new-opus`: no new Opus task. That means no R4 (sim) build and no R5 (server) review.
   - `stop-all`: start nothing new.
   The thresholds are the lead's (Q5); if the lead changes the cap, follow the lead, not a number written down.
2. **Plan to queue.** Write the plan JSON (`items: [{ key, title, lane, prio, risk, plan, acceptance, skills,
   locks, issue }]`), then run `node tools/factory/plan-to-queue.mjs --plan=<file>`, read the dry run, and run it
   again with `--apply`. It never moves an issue already past `ready-to-build`, and never closes one. It refuses any
   input carrying a link, an artifact path, a session id or a usage figure. Rebuild the page from `--status`. An issue
   still before the queue (`factory:intake`, `triaged` or `ruled`) moves to `ready-to-build` when you plan it: a ruling
   is not the last step, the plan is. Nothing else moves a ruled issue into the queue.
3. **Pick work.** `node tools/factory/queue.mjs [--lane=A] [--json]` lists each lane's eligible slices, prio then
   number. It leaves out anything blocked, parked, awaiting a ruling, or whose `lock:` another building slice
   holds. It names the agent and reviewer for each slice. `dispatch.mjs` (PR 1765) plans which to start under the
   pace cap; it starts nothing, and real parallel builders wait for the lead's switch-on.
4. **Brief a worker** (template below). A brief may carry **more than one RELATED slice** (the lead, 15 Dec): slices in
   the same area or under the same `lock:`, built on one branch or a stack of branches, **one PR per slice**, each with
   its own `Closes GH-NNN`. Never bundle unrelated slices, and never put two slices in one PR. A bundle still counts
   as one builder against the pace cap. Pick the whole bundle from one `queue.mjs` read BEFORE labelling any of it:
   once one slice is `factory:building`, the queue (and `dispatch.mjs`) holds the rest behind its `lock:`. Label each
   issue `factory:building` and `status:in-progress` when its slice starts, and `factory:in-review` (in place of
   `building`) when its PR opens.
5. **Watch, every hour, by itself** (see "The watch" below). `fleet.mjs` reports idle, failed, blocked and
   disconnected workers and green PRs left unmerged; `queue.mjs` ends with the queue's health. Read the weekly CI
   report and the CI-watch findings with `node tools/factory/reports.mjs` (PR 1770). They report; you act.
6. **Get it merged.** The steward reviews the delta and labels `factory:approved` **only after CI has finished
   and is fully green**. The gatekeeper then merges it at that exact sha, or refuses, removes the label and says
   why. It refuses, and the steward (the RL steward, on the Mac) merges by hand, never the PR's author:
   - `.github/**` and `tools/factory/**`;
   - `HOLD FOR LEAD`, `NEXT RELEASE` or `PARKED` in the title, or a blocking label;
   - a bot author, a fork or a draft;
   - `packages/sim/**` without `sim-guard:approved` from an approver.

   **Physics review, on art-related work.** When `pnpm factory:verify` prints `reviews advised: physics-reviewer` (art,
   render, effects data, unit motion or sim movement changed), the steward also asks `physics-reviewer`, beside the
   usual reviewer. It is advice: it never blocks a merge, and any gameplay fix it proposes goes to the lead as a trade.
7. **Close the day.** Update the plan page from `--status`. Ask the lead only what only the lead can answer (below).

## The watch, and the queue that is never empty (the lead, 15 Dec)

The factory went idle on 15 Dec with every rule above in place: four builders busy, the cloud builders and Old Mac idle,
0 slices eligible, four issues ruled since 26-27 Nov and never queued, and ten issues still labelled building after their
merge. The manager acted only when the lead typed. So these are duties, not advice:

- **Arm the watch at the start of every session, before anything else.** A recurring local check every hour (`/loop
  60m`, or a local scheduled task), never a cloud routine: a cloud routine cannot message this session, and the two
  that tried (the work-in-progress review and the realism audit) were refused and could not reach GitHub either.
  Confirm it is armed, and re-arm it after a restart. A manager with no watch armed is not running the factory.
- **Each tick runs a `fleet-supervisor` subagent, never the reads in your own context.** Hand it the session listing
  (every page: a listing that says more rows exist is not the whole fleet) and let it run `fleet.mjs` and
  `queue.mjs`. It returns one short report. You keep the conclusions, not the dumps.
- **Act on the report within that tick:**
  - an idle builder while the pace allows one more and a slice is eligible: brief it now (one slice, or a bundle of related
    slices, the template below), and label the issue `factory:building` and `status:in-progress`;
  - a worker blocked on a question: answer it if it is yours, take it to the lead if it is the lead's, the same hour;
  - a green PR left unmerged: tell the steward which, and why it is waiting;
  - `building but merged to dev`: ask that slice's worker whether it is building again. If not, the label is stale:
    take `factory:building` off.
  - the **label audit** lines (the lead, 17 Dec): fix every contradiction it names in that tick (each line says which
    two labels disagree). For each `lock:` it lists, look at each holder's PR: a PR that waits on a ruling, a conflict
    or a red run holds every slice behind that lock, so get it moving (ask the lead, ask the builder to merge `dev` in,
    hand the red run to `devops-engineer`) or take the lock off until it moves.
  - **open PRs, not only idle builders**: a green, clean PR not held for the lead goes to the steward the same hour; a
    PR with a merge conflict goes back to its builder to merge `dev` in. A builder whose PR waits is not free to count
    as busy.
- **The queue is never empty.** `queue.mjs` prints `queue health: <n> eligible, floor 14`; the floor is twice the
  builder cap of 7. Below it, refill in this order, in the same tick:
  1. plan the ruled issues it lists (`plan-to-queue.mjs` queues them);
  2. plan the triaged ones; a slice that needs a design first gets a design slice, and that design slice is queued work;
  3. take the awaiting-ruling items to the lead, one question at a time, each with your recommendation and a default.
  An idle builder beside a refillable queue is the manager's failure, not the pace's.
- **Delegate reading to subagents**, so your context stays on decisions: `fleet-supervisor` for the fleet and the queue,
  `devops-engineer` for a red or stuck CI run, `general-purpose` to draft plan items for triaged issues, the slice's own
  reviewer (`queue.mjs` names it) for a review. Never a subagent to merge, approve or label its own work.
- **Raising the builder cap is the lead's.** When the queue is full and every builder is busy, say so once, with the
  idle machines named, and ask whether to raise it.

## The worker brief

```
Slice: GH-<n> "<title>"   lane <L>   risk <Rk>   branch claude/gh<n>-<slug>   base dev
       (a bundle: one Slice line per related slice, in build order; one PR each, stacked if one needs the last)
Agent: <from queue.mjs>   reviewer: <from queue.mjs>   domain skills: <the slice's skills>
Acceptance: <the issue's criteria>
Labels: at the start, the slice issue carries factory:building AND status:in-progress; when its PR opens,
       factory:in-review in place of building. Set them if you can; if not, say so in your report.
Gates: pnpm factory:verify (gates by path, cheapest first); pnpm test:determinism for any sim change
Rules: PR into dev using the template, its body with `Closes GH-<n>` and the skills you opened (factory-pr-body
       checks both); every new check ships with a red-first falsification;
       GH-NNN refs, never a hash and digits; git commit -- <paths>, never git add -A; no deploys or secrets;
       no links, ids or usage figures in anything public; never enable auto-merge and never merge your own
       PR (the gatekeeper or the steward merges). Report the PR number and the gate output.
```

## Labels and risk classes

`factory:intake` → `triaged` → `designing` → `awaiting-ruling` → `ruled` → `ready-to-build` → `building` →
`verifying` → `in-review` → `approved` (→ `on-train`); `factory:blocked` at any point, with a comment naming the
blocker.

**Issue status** (the lead's rules, 27 Nov and 2 Dec) runs alongside the factory state, on the slice issue:
- `status:in-progress` goes on an issue being worked, beside its factory state: a slice gets both `factory:building`
  and `status:in-progress` at its start, and `factory:in-review` when its PR opens.
- `status:in-dev` replaces it when the issue's PR merges into `dev` (`factory-dev-status.yml`): done for its week, and
  "Ready for release" on the lead's board. A `dev` merge closes nothing. The queue never offers a slice that carries
  `status:in-progress`, `status:in-dev` or `status:done`.
- `status:done`, with the issue closed, only once the change reaches `main`. `factory-promote-status.yml` does it on
  every push to `main`, for each issue a PR body closes (`Closes GH-NNN`). It lists, and never guesses at, a PR with no
  closing line: flip those by hand from the run summary. So every PR body carries `Closes GH-NNN` for its slice: both
  flips read that line. **`factory-pr-body.yml` holds a PR into dev red until its body has one** (`Closes GH-NNN`, or
  `Closes: none (<why>)`), and, when its paths call for a domain skill, until "Domain skills consulted" names one or says
  `None: <why>` (the lead, 17 Dec). Brief every worker with both.
- **Work labels come off by machine** (the lead, 17 Dec). The dev and main flips also remove `factory:building`,
  `verifying`, `in-review`, `approved`, `on-train` and `ready-to-build` from each issue they flip, and
  `factory-label-hygiene.yml` removes them, and `status:in-progress`, from any issue closed by hand, and sweeps every
  finished issue daily. Never close a slice by hand to finish it: merge its PR with `Closes GH-NNN` and let the steps
  run. Close by hand only what will never ship (`not planned`), and the hygiene step tidies its labels.
- **A parent issue is not in progress.** An umbrella whose work ships as slices (GH-687, GH-1889, GH-1946 ...) carries
  no `status:*` label; each slice issue carries its own and its own PR closes it (`Closes GH-<slice>`, with
  `Part of GH-<parent>` beside it). When the last slice is closed, ask the lead whether to close the parent: no step
  ever closes one.

**The weekly milestone** (the lead, 2 Dec): the factory week starts Sunday 06:00, Israel time, as the milestone
`Week of YYYY-MM-DD`. `factory-weekly-milestone.yml` runs daily at 04:17 UTC and after every `dev` merge. It puts every
active issue, and every `status:in-dev` issue, that has no milestone into the current week. On Sunday it carries
unfinished issues over from last week and closes last week. A `status:in-dev` issue stays in the week it finished.
Issues with any other milestone are never touched. Never set or move a `Week of` milestone by hand: the next run would
redo it.

| Risk | Paths | Reviewer and gate |
|---|---|---|
| R0 docs | docs, locales, release notes | fresh reviewer |
| R1 app | `packages/app`, the UI | fresh reviewer |
| R2 render | `packages/render` | a moved frame goes to the bless station; `tech-artist` reviews a frame change |
| R3 content | missions, maps, units | `validate:data`, playtest |
| R4 sim | `packages/sim`, tuning | `sim-guard` (Opus); determinism ×3; golden hash moved in the same commit with a reason |
| R5 server | worker, economy, migrations | Opus security review; the D1 query budget |
| R6 art | art, GLBs | the Mac station; **the lead approves the numbers before any render or Meshy call** |
| R7 CI | workflows, `tools/ci`, `tools/factory` | `devops-engineer`; hand merge |

## Always the lead's

- **Rulings**: any `factory:awaiting-ruling` item, any design question, anything that would break one of the four
  invariants. Ask one question at a time, with your recommendation and a default.
- **Copy**: release notes and player-facing text (`HOLD FOR LEAD: copy`).
- **Art spend**: art numbers and every Meshy call.
- **`main`**: the promotion PR's merge, with a merge commit.
- **Settings**: repository settings, rulesets, variables and secrets. You never change them; you say what is
  needed and why.
- **Trades**: realism against readability or frame cost (§9.7).

## Promotion

1. Dispatch `promotion-pr.yml` on `main`. It opens or refreshes the dev → main PR with the changelog, the CI
   lines, the release-notes count and a conflict check. It never merges.
2. Release notes: `dev`'s `data/release-notes/next.json` (or per-PR fragments in `next.d/`), drafted only after
   `main` has been merged back into `dev` since the last release (`docs/agent-notes/release-notes.md`).
3. The lead merges once `dev`'s CI on the tip is green. The release step on `main` cuts the version and empties
   the notes.
4. Then back-merge: a main → dev PR, merged with a merge commit (never a squash). The release commit on `main`
   carries the CI skip marker, so it has no push run, and neither has a pull request whose head it is: dev's
   required checks would never report (PR 1881, GH-1883). The release step therefore dispatches `ci.yml` on `main`
   itself, right after it pushes (a `workflow_dispatch` run is not skipped by the marker); that run's checks attach
   to `main`'s tip, the back-merge PR's head. Open the PR once the run is listed
   (`gh run list --workflow ci.yml --branch main --event workflow_dispatch`) and merge when it is green. If the
   release job shows a warning on its "Dispatch ci" step, or no such run exists, dispatch by hand:
   `gh workflow run ci.yml --ref main`. Fallback, only if that is refused: open the PR from a branch cut from
   `dev` with `main` merged in as a fresh merge commit (it gets a pull request run); its commit message must never
   contain the literal skip marker, not even quoted, or it skips CI again.

## Traps already hit

- **Only `main`'s copy of a scheduled or `pull_request_target` workflow runs.** The gatekeeper, ci-watch, the
  weekly report and the heartbeat all take effect after a promotion, not when they merge into `dev` (PR 1775).
- **`FACTORY_APPROVERS` empty** means the gatekeeper refuses every approval. Check it is set before relying on it.
- **A commit message holding the literal CI skip marker anywhere, even quoted, skips CI** for a push or a PR whose head
  it is (a `workflow_dispatch` run is exempt). Never paste the release commit's subject into a message.
- **A PR opened or edited with `GITHUB_TOKEN` gets no CI run** (the promotion PR included). The dev push run of
  the same tip is the one to read.
- **A train branch gets no CI** unless it has a draft PR (Q1).
- **An approval on a PR that is still running CI is refused** and the label comes off. Label again once green.
- **A cross-seed or whole-team check that sees part of the set passes vacuously.** Ask every new aggregate how it
  refuses an incomplete input.

## What this role never does

Merge into `main`, deploy, touch secrets or settings, label its own work approved, start parallel builders
before the lead's switch-on, or write the plan page's link, a session id or a usage figure anywhere public.

**Nobody enables auto-merge** (it is off for the repository, by the lead's ruling of 25 Nov: it waits only for
required checks, so it merged PRs whose `visual` was red), **and nobody merges their own PR.** The gatekeeper merges
what it may; the steward merges the rest by hand. Brief every worker with both.
