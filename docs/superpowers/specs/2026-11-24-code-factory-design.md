# The code factory: from a ticket to `dev` with no idle hands (design)

Status: **RULED 24 Nov 2026.** The lead answered all 18 questions (and one more, Q19, on 24 Nov), advised by an independent Fable review. **§0
(Rulings) controls**: where it differs from a later section, §0 wins, and the later sections stay as the reasoning.
Nothing is built yet.
Written 24 Nov 2026 from `origin/dev` `d379278`. Sources: the PM session's account of the process (24 Nov, quoted in
§1), `CLAUDE.md`, `docs/HANDOVER.md`, `docs/agent-notes/main-green.md`, `.claude/agents/*`, `.github/workflows/*`, and
the last 30 PRs and 40 open issues on GitHub.

The goal: **a feature moves from a GitHub issue to a merged PR on `dev` through fixed stations**. Each station has one
owner (a session or an agent), one input, one output and one gate. The four invariants, the house rules and the
lead's gates do not change. The factory makes them cheaper to keep, and it removes the hours a green PR spends
waiting for someone to notice it.

---

## 0. Rulings (the lead, 24 Nov 2026, advised by Fable): these win

**Four facts the Fable review found and the sections below missed** (each verified on `dev` at `f227bf7`):
1. **A train branch gets no CI.** `ci.yml` runs on `push` to `main` and `dev`, and on `pull_request`, and nothing
   else. A train (S7) therefore needs a draft PR per train, or a trigger change.
2. **The bless workflow can commit with no human look.** `visual-baseline-bless.yml`'s `direct: true` commits a new
   baseline straight to `dev`.
3. **The watchdog threshold in §7.1 barely beats the timeouts.** `visual`'s measured worst case is 93 min, so p95 × 1.5
   is about 140 min, which is its timeout.
4. **Nothing reads weekly usage or per-session tokens**, yet the governor, the receipts and the auditor assume it.

Also: `playtest.md` carries 2 stale references, on top of the three stale agents §9.5 names.

| Q | Topic | Ruling | Fable's advice |
|---|---|---|---|
| 1 | Merge train (S7) | **Declared stacks only (`train:<name>`), at most 4 PRs, as a trial; review after three trains.** Each train runs CI through a draft PR. No grouping of unrelated PRs | same |
| 2 | Event-driven steward (S6) | **Yes, fail-closed.** It merges on green + APPROVE (the gatekeeper merges directly; auto-merge is off, see "Step 2: merge on green" below) unless the title, a label or a path matches the exclusion list: `HOLD FOR LEAD` (title or label), bless bot PRs, `data/arena/results.json`, the promotion PR, `.github/workflows/**` | same |
| 3 | Default on deadline (S3) | **Docs and UI copy and layout only, after at least 48 h.** Every defaulted item is listed on the promotion PR for veto | same |
| 4 | Queue on GitHub (S0) | **Yes: labels are the queue.** `cloud-queue.md` is retired; the PM ledger stays local for rulings and preferences | same |
| 5 | Pacing (S0) | **Opus stops at 5 points ahead of pace; all new tasks stop at 90% of the week.** The source is Q17 | same |
| 6 | Bless (S8) | **Three captures, refuse on disagreement, and `direct: true` becomes lead-only in the same change** | same |
| 7 | Parallel builders (§6) | **7 builders, auto-lowered by the governor** (the lead raised it from 4 on 15 Dec 2026, with the cloud builders idle and the queue empty; `BUILDER_CAP` in `pace.mjs`). The lead chose 4 first, over Fable's advice; the governor and the stuck-CI metric are the guard | 2, across slices only, until 3 plans are measured |
| 8 | Release notes (S9) | **Per-PR fragments plus the verify check, switched on after the current promotion (PR 1747) lands.** One supervised promotion compares the fold with a hand draft | same |
| 9 | Overseers (§7) | **`fleet-supervisor` now, hourly, obeying the pace hold; `devops-engineer` weekly CI report; `factory-auditor` deferred** until receipts and a usage source exist | same |
| 10 | Dashboard (§8.2) | **Use and improve the lead's existing plan page** (the execution-plan artifact the PM rebuilds daily), not a new page. It already carries an executive board, the weekly usage reading and token tables by lane, so the factory gets **a "Code factory" section added to the PM's daily rebuild**: the five GitHub-derived metrics first (green-to-merge wait, CI hours per merged PR, the lead's ruling queue, main red share, stuck runs), then the rest as each gets a baseline. An edit made outside the rebuild would be overwritten the next morning. GitHub stays the source of truth. The page is shared by link, so it carries no secrets | a daily Actions summary first. 25 Nov: no public board issue; reports go to Actions summaries and artifacts, read by the PM into the private page |
| 11 | Studio roster (§9) | **Refresh `render-vfx`, `blender-art`, `content-validator` and `playtest`, add the agent-file check, and add `backend-engineer`, `release-manager` and `tech-artist`.** The rest wait for receipts. *`tech-artist` added by the lead on 24 Nov, after re-anchoring it on realism and the wow (§9.7); it starts with the hero-moment list and captures* | refresh plus `backend-engineer` and `release-manager` |
| 12 | Producer skill | **Commit it after the lead's review, scrubbed as public text**: no session or artifact ids, budgets or personal preferences, and short | same |
| 13 | Phase locks (§9.4) | **Deferred until the Steam demo (GH-1418) has a date** | same |
| 14 | CI watchdog (§7.1) | **A scheduled GitHub Action (no tokens), never a cloud session.** It cancels after 20–30 min with no step finishing and re-runs failed jobs once. **Never on `main`**, whose run carries the release step | same |
| 15 | Readability gate (§9.7) | **A trade always comes to the lead. The scorecard is report-only until its noise floors are measured**, per the repo's floors-from-measured-runs rule. *Re-anchored by the lead on 24 Nov: technical art's goal is realism and a wow effect; readability and the preset's cost budget are its guard rails, and the lead's wow review is its truth signal (§9.7)* | same |
| 16 | Learning loop (§8.5) | **Post-mortems as issue comments, freely. A playbook line lands only by reviewed PR, with at most ~20 lines per station** | same |
| 17 | Usage source (new) | **The PM reads usage each day (`get_usage` or by hand), PRIVATELY, and passes it to `tools/factory/pace.mjs`; the reading is never posted to a public issue or written to the repo, and only the decision (`ok`, `no-new-opus`, `stop-all`) and the builder cap may be shared.** The repository and its issues are public, so the usage figure stays on the PM's private plan page, which already records such readings by hand. *Amended 25 Nov 2026: this replaces "posts it to a public issue; scripts read that post"; token metrics built on a posted reading wait for a private source* | same |
| 18 | Unattended rights (new) | **Q1, Q2 and Q14 are one grant with one exclusion list. Before any of it is built, verify what the steward's GitHub credential can do, and require CI checks on `dev`'s branch protection**, so a steward bug cannot merge red | same |
| 19 | Who runs technical art (new, 24 Nov) | **Split by hardware, one owner.** The `tech-artist` agent (Opus for judgement and review, Sonnet for scripts) runs on the cloud worker "RL cloud — probes", renamed "RL cloud — tech art and probes". It owns the hero-moment list, realism briefs, review of every R6 and frame-moving R2 change, the realism checks and the budget numbers. Hero-moment captures, look-dev and Blender run on the Mac station at its request, batched into the one Mac slot by the PM. Meshy still needs the lead's typed go. `render-vfx` and `blender-art` build, and do not judge their own output; `perf-analyst` owns the cost side of each trade. **The lead gives the wow verdict and rules on trades**; the producer owns the schedule and the Mac queue | — |

### 0.1 The ruled build order

| Step | What | Rulings |
|---|---|---|
| P0 | **Prerequisites**: verify the steward's credential; require checks on `dev`; the PM's daily private usage reading, passed to `pace.mjs` | Q17, Q18 |
| 1 | `factory:*` labels, issue form, PR template; the queue moves to labels | Q4 (F0) |
| 2 | The event-driven steward with the fail-closed exclusion list, plus the heartbeat | Q2 (F2) |
| 3 | Refresh the four stale agents; the agent-file check (with its falsification); add `backend-engineer`, `release-manager` and `tech-artist` on "RL cloud — tech art and probes" (Q19; its first output: the ranked hero-moment list and the first wow captures, batched on the Mac); `pnpm release:align` | Q11 (F10, part of F11 and F13) |
| 4 | `fleet-supervisor` hourly; the `devops-engineer` weekly report; the CI watchdog as a GitHub Action, never on `main` | Q9, Q14 (part of F8) |
| 5 | Factory metrics on the lead's existing plan page, starting with the five GitHub-derived ones | Q10 (part of F9) |
| 6 | Release-note fragments and the verify check, after PR 1747 lands, with one supervised fold | Q8 (rest of F13) |
| 7 | The merge train for declared stacks, at most 4, through a draft PR | Q1 (F3, narrowed) |
| 8 | The three-run bless; `direct` made lead-only | Q6 (F4) |
| 9 | `factory:verify` and the gate matrix; the pacing governor (5 points / 90%) | F1, Q5 (F6) |
| 10 | Parallel builders, 4, auto-lowered | Q7 (F7) |
| 11 | The learning loop: comment post-mortems, capped playbooks | Q16 (F15) |
| 12 | The realism checks (sourced from the domain skills), the hero-moment captures and wow review, and the readability scorecard as a guard rail, report-only until calibrated | Q15 (F16) |
| — | **Deferred**: `factory-auditor`; the other wave 1 roles (`audio-designer`, `ux-designer`, `qa-engineer`); wave 2; wave 3 (publishing, LiveOps); phase locks | Q9, Q11, Q13 |
| any time | The scrubbed producer skill, after the lead's review | Q12 |

Fable's scope warning stands: the full roll-out is roughly 22 to 27 agent-days during a usage hold. Steps 1 to 6 fix
most of the listed pain for about a quarter of that, so the order above front-loads them.

### 0.1.1 The plan page, the queue and the status

Ruling Q4 (the lead, 24 Nov 2026): **GitHub labels are the queue.** The PM plans in a private, link-shared page that is
rebuilt daily; it is too big, too stale and too much prose for a worker to read. The bridge is two scripts:

- `tools/factory/plan-to-queue.mjs` files or updates ONE slice issue per planned item, labelled `factory:ready-to-build`
  (with `lane:`, `prio:`, the risk label and any `lock:` labels).
- `tools/factory/queue.mjs` is what a worker pulls from. It is read only: the open `factory:ready-to-build` slices per
  lane, ordered by prio then issue number, minus anything blocked, parked, awaiting a ruling, or whose `lock:` another
  `factory:building` issue holds. A slice with no risk label is listed as needing triage, never as eligible. It names the
  agent and reviewer by risk class.

**The PM's daily steps:**

1. Write the plan JSON from the page: `{ "items": [{ "key", "title", "lane", "prio", "risk", "plan", "acceptance",
   "skills", "locks", "issue" }] }`. `key` is the item's stable id on the page; `issue` links an existing issue.
2. Run `node tools/factory/plan-to-queue.mjs --plan=<file>` (a dry run), read it, then run it again with `--apply`.
   An issue is matched by the hidden marker `<!-- factory-plan-key: <key> -->` in its body, or by `issue`.
3. Rebuild the page from `node tools/factory/plan-to-queue.mjs --status`: per key, the issue, its `factory:*` state,
   whether it is closed, and its title.

**What it never does.** It never moves an issue already past `ready-to-build` (building, verifying, in-review, approved,
on-train, blocked): only an issue with no `factory:*` label gets `factory:ready-to-build`. It never closes or deletes.
An issue whose key has left the plan is reported as `dropped` and left alone; the PM decides.

**Privacy.** The repository is public and the plan page is private. An issue carries "the PM's plan page" as its source
with no link. An input containing `claude.ai`, an artifact path, a session id, a usage percentage or a token figure is
refused, by `validatePlan` and again when the body is built. No issue, comment, file or log may carry any of them.
The pacing governor follows the same rule: the PM passes the usage reading to `pace.mjs` privately, and only its decision
and builder cap (`pace: ok; builders: 7`) may be shared in an Actions summary.

#### Step 2: merge on green (lions-gatekeeper)

The steward approves with the label `factory:approved` (GitHub forbids approving your own PR, and agents act as the lead),
**after CI has finished and is fully green**: the gatekeeper cannot wait for CI, because `check_suite` and `workflow_run`
trigger only from the default branch, and GitHub's auto-merge waits only for the `dev` ruleset's REQUIRED checks (`gates` and
the three `determinism` legs), so a red `memory` or `visual` would still merge. So `.github/workflows/factory-gatekeeper.yml`
runs on `pull_request_target` for PRs into `dev`. That event runs the workflow file, and checks out the code, of the
repository's DEFAULT branch, `main`, whatever the PR's base (GitHub's rule since November 2025; measured here when the first
live label, on PR 1766 at 09:45Z on 25 Nov, started no run because `main` had no factory workflows yet). So a PR cannot edit
the gatekeeper to merge itself, and **a gatekeeper change takes effect only after a promotion**: the same holds for every
`schedule`, `check_suite` and `workflow_run` workflow (ci-watch, the weekly report, the steward heartbeat), while
`factory-labels` runs on a push to `dev` and so runs `dev`'s copy. Then `tools/factory/gatekeeper.mjs` reads the live PR, its changed files and the check runs and commit statuses
of its head sha. `checksVerdict` is ok only when there is at least one run, every run is `completed` with a conclusion of
`success`, `skipped` or `neutral`, and `gates`, `memory`, `visual` and `determinism (ubuntu-latest)` are present and
`success` (the macos and windows determinism legs must be present, and may be `skipped`). With an ok verdict and no
exclusion the gatekeeper squash-merges NOW, as the GitHub App `lions-gatekeeper`, the exact reviewed head sha
(`expectedHeadOid`), headline `<title> (PR <n>)`; auto-merge is no longer used (a merge GitHub refuses is commented and
nothing more). With a not-ok verdict it comments the reasons ("visual is still running", "memory failed", "visual is
missing") and removes `factory:approved`; the steward labels again once CI is green. It fails closed: no merge for a draft, a
fork, a bot author, a HOLD FOR LEAD, NEXT RELEASE or PARKED title, a blocking label, a head of `main` or `visual-bless/`, more
than 3000 files, or a change under `.github/workflows/`, `.github/factory-labels.json`, `tools/factory/gatekeeper.mjs`,
`tools/is-main.mjs` (every gate's entry test, GH-2591) or `data/arena/results.json`. **Any change under `packages/sim/` is excluded unless the PR also carries `sim-guard:approved`**
(sim-guard reviewed it: invariants, determinism, golden hash). New commits, a draft conversion, an unlabel or a newly
applicable exclusion stops the merge (new commits and a draft also remove the label); auto-merge is never armed (see the ruling below).

The approval and the sim-guard label count only when applied by someone in the `FACTORY_APPROVERS` repository variable
(comma-separated logins; it fails closed when empty, so nobody may approve until it is set). While agents act as the lead,
that limits who may approve but cannot separate the author from the approver. A merge happens only on the `labeled` event
for `factory:approved`, at the sha that event carries, never on a later `synchronize` or a re-run.

The app key is confined: `STEWARD_APP_PRIVATE_KEY` appears in exactly one job, which checks out the default branch only
(`ref: ${{ github.event.repository.default_branch }}`, written out rather than left to the event's default, and
`persist-credentials: false`) and runs no `pnpm`, `npm` or `npx`; `gatekeeper-workflow.test.ts` pins this.

Recommendation to the lead: also add `memory` to the `dev` ruleset's required checks, as a second lock behind the gatekeeper.

The lead's settings: the repository variable `STEWARD_APP_ID` with the secret `STEWARD_APP_PRIVATE_KEY` (the app's PEM;
both empty means "gatekeeper not configured: no action"), and `FACTORY_APPROVERS`. The app needs Contents and Pull
requests write permissions and must be installed on this repository.

**Auto-merge is off, and stays off** (the lead, 25 Nov 2026): Settings → General → "Allow auto-merge" is unchecked.
GitHub's auto-merge waits only for the ruleset's required checks, so it merged PRs with a red `visual`; the gatekeeper
merges directly and needs none of it. **No agent enables auto-merge on any PR, and no agent merges its own PR.** A PR
the gatekeeper excludes is merged by hand by the steward (the RL steward, on the Mac), never by its author.

---

## 1. The process today (as built, 24 Nov 2026)

### 1.1 Intake → spec → plan

| Step | Today | Where it lives |
|---|---|---|
| Intake | The lead asks the PM session in chat, an audit turns into tickets (the 15 Nov commercial-readiness audit became GH-1378 to GH-1420: 12 dimensions, target 80 each), or an older GH issue | GitHub issues with labels `lane:A-D`, `area:*`, `type:*`, `plan:gate`, `parked` |
| Design | An agent writes `docs/superpowers/specs/<date>-<topic>-design.md` (Opus or the `Plan` agent for judgement, Sonnet for mechanical work). The repo has 163 specs | `docs/superpowers/specs/` |
| Plan | `superpowers:writing-plans` writes `docs/superpowers/plans/<date>-<topic>.md`: goal, architecture, §0 "spec checked against the code", lead rulings, tasks in waves, an estimate. The repo has 119 plans | `docs/superpowers/plans/` |
| Campaign work | The agent chain `campaign-historian` → `campaign-designer` → `narrative-designer` → `level-scripter` → `mission-author` → `playtest`, against `docs/campaign/README.md` | `.claude/agents/` |
| Approval | The lead rules in chat on one question at a time, each with a recommended default, or on a PR titled `HOLD FOR LEAD`. Rulings are written to the issue, the PM ledger and the execution-plan artifact | the issue, the PM's local `_coord/` folder, the execution-plan page (private; never linked from the repo) |

### 1.2 Execution

- **Unit of work:** a WP is split into slices, and each slice lands as one PR into `dev`. Stacks are common: the
  GH-1680 credits stack ran C0 to C10 as PRs based on each other (PR 1721, 1725, 1727, 1729 and 1730 all merged on
  24 Nov).
- **The PM** is a local session on the lead's Mac. It briefs workers with `send_message` ("No questions needed", the
  house rules, "when done, continue with the next item"). Its queue is a local file, `_coord/cloud-queue.md`. Its loops
  are local `CronCreate` jobs: a pacing check about hourly, a cloud keepalive every 30 to 60 minutes, an idle-worker
  check every 4 hours, and a daily plan-artifact rebuild.
- **The cloud workers** are CPU-only Linux, with no GPU, Metal, Blender or Meshy:

| Session | Owns |
|---|---|
| RL worker ("the steward") | merges **every** PR into `dev`, refreshes stacks, dispatches blesses, spawns fixers and reviewers as its own sub-agents, keeps the promotion PR current |
| RL cloud regression | regression watches, reported on GH-559 |
| RL cloud - balance | the GH-1385 test survivors and the GH-1400 reads (tuning itself is parked by ruling) |
| RL cloud PR - checks | the daily PR and ticket checks (GH-1378, GH-1409) |
| RL cloud — probes | headless probes (GH-1410, GH-1413) |
| Roaring Lion cloud | content and i18n, Act IV (GH-1396, GH-1406, GH-1408, GH-1438) |
| RL cloud bot | the lead's own; not briefed by the PM |

- **The Mac station:** at most 3 in-session subagents. Metal browser checks and Blender run one at a time. Meshy needs
  the lead's typed go for every call.
- **Pacing:** the weekly usage resets on Wednesday at 11:00Z. A lead-ordered hold runs until 25 Nov 11:00Z (stop at
  90%, no new cloud tasks).

### 1.3 Agents and skills in use

| Kind | Used for |
|---|---|
| `general-purpose` (Sonnet) | builds, fixers, plan-page rebuilds. It is the most used |
| `Plan` (Opus) | designs |
| `sim-guard` (Opus) | anything under `packages/sim/`, and `pnpm test:determinism` |
| `render-vfx`, `perf-analyst`, `balance-analyst` (Sonnet) | the renderer; frame and tick costs; balance reads, which are report-only |
| `blender-art` (Sonnet; Meshy designs run as Opus at high effort) | art, on the Mac only |
| `mission-author`, `playtest` (Sonnet) | missions |
| `content-validator` (Haiku) | the full gate sweep |
| `campaign-*`, `narrative-designer`, `level-scripter` | the campaign chain |
| Skills | `roaring-lions-pm` (the PM's own role skill, local), `code-review` (the steward's reviewers), `superpowers` (writing-plans, subagent-driven-development, systematic-debugging, TDD), the five domain skills in `.claude/skills/`, the artifact skills |

The model rule (HANDOVER §7): **Haiku** for mechanical work, **Sonnet** to implement and review tasks, **Opus** for the
sim, the renderer, adversarial verification and final review. Infantry art gets an Opus high-effort review before it
merges.

### 1.4 Gates from a branch to `main`

1. **Local, run by the worker:** lint, typecheck, the touched specs, `validate:data` / `validate:ui` /
   `validate:meshes` as relevant, and `test:determinism` for a sim change. A new check arrives with its falsification
   (a one-line mutation shown going red) in the commit message. **Never local:** `ui:routes`, `ui:shots`,
   `golden-baseline`.
2. **CI (`ci.yml`, about 1.5 h a run):** `changes` (it decides whether `determinism` runs), `determinism` on three
   OSes, `gates` (130-minute timeout: vitest, `validate:*`, playtest, versus pins, cron budgets, the twin check),
   `memory`, `visual` (140-minute timeout: golden-baseline on SwiftShader, layer A/Bs, the three-engine hash,
   `ui:routes`, `ui:shots` report-only), `visual-backends` (webgl2/webgpu), `visual-parity`, then `version`.
3. **Review:** the steward spawns one fresh reviewer per PR, a delta review in the code-review style. It answers
   APPROVE or APPROVE-WITH-NOTES, and a real finding goes back to a fixer.
4. **Bless:** the `visual-baseline-bless` workflow opens a bot PR. The PM pulls the before and after frames, and the lead
   looks at them before anything merges. Nobody widens a threshold.
5. **Merge into `dev`:** the steward, and only on green.
6. **Promotion `dev` → `main`:** weekly. `promotion-pr.yml` opens the PR, with the deploy steps from
   `data/release/deploy-steps.json` listed first. The lead merges it with a merge commit, applies the D1 migrations and
   deploys by hand.

### 1.5 Where the state lives

GitHub issues and PRs are the truth (title prefixes `HOLD FOR LEAD`, `NEXT RELEASE`, `PARKED`). Probe reports are
issue comments. Three other stores sit alongside them. The PM's ledger and queues are on the lead's Mac
(`_coord/resume-2026-11-01.md`, `cloud-queue.md`, `metal-queue.md`). The plan artifact is rebuilt daily.
`docs/HANDOVER.md` is a routine-written ledger: its stamp is 15 Nov, and its §8 handoff prompt is from 28 Sep.

---

## 2. What it costs today (the PM's ranked pain points, with the data behind them)

| # | Pain | Evidence | Station that fixes it |
|---|---|---|---|
| P1 | **CI is serial and costs about 1.5 h a run**, multiplied by stacked PRs that are refreshed one at a time | A 6-PR credits tail would have cost about 6 h. Collapsing it into one combined run and one review cost about 1 h | S7 merge train |
| P2 | **Bimodal visual frames** block unrelated PRs and invite wrong blesses | the minimap ring fade (PR 1746), foliage sway in the minimap photo, the insignia SDF race (GH-1741, PR 1742) | S8 bless station |
| P3 | **The steward idles.** Its scheduled check-ins sometimes do not fire, so a green PR waits 2 to 10 h | PM nudges | S6 event-driven steward |
| P4 | **Hard budgets are found late**, at refresh time and not at design time | the D1 50-query cap (PR 1481 and PR 1502 collided, PR 1728), `MAX_STRUCTURES` 256, the heap ceiling (PR 1566 raised twice, PR 1740 at 160 MiB, GH-1739) | S2 budget pre-flight |
| P5 | **The lead is the queue.** `HOLD FOR LEAD` piled up to 13 of 17 PRs | fixed in part by moving "before deploy" items to the promotion checklist | S1/S3 ruling batches |
| P6 | **The shared working tree** races on the git index | the house rules on `git add -A`, `git checkout <file>` and pathspec commits | S4 one worktree per slice |
| P7 | **Token pacing** was eyeballed, and Opus ran ahead of the weekly pace | the hold until 25 Nov | S0 governor |
| P8 | **Orchestrator misreads:** open PRs sorted by `updatedAt` treated as merge order; thumbnails judged without cropping | PM self-report | S6/S8 explicit filters, cropped diffs |
| P9 | **State is split** across GitHub, the Mac-local `_coord/` files, an artifact and a stale HANDOVER, so a cloud station cannot read the queue | `cloud-queue.md` is on the Mac only; HANDOVER is 9 days stale | S0 state on GitHub |
| P10 | **No intake template.** `.github/` has no issue forms and no PR template, so every ticket's shape is improvised | `ls .github` | S1 intake |

---

## 3. The factory: stations and the conveyor

### 3.0 The suggested flow

```mermaid
flowchart TB
    classDef lead fill:#fde68a,stroke:#b45309,color:#1f2937
    classDef gate fill:#fee2e2,stroke:#b91c1c,color:#1f2937
    classDef agent fill:#dbeafe,stroke:#1d4ed8,color:#1f2937
    classDef obs fill:#dcfce7,stroke:#15803d,color:#1f2937

    subgraph IN["Intake and design"]
        S1["S1 Intake<br/>issue form, risk class<br/>(Haiku triage)"]
        S2["S2 Design<br/>spec + plan<br/>§B budgets, §G gates, touch sets<br/>(Plan / Opus)"]
        S2c{"spec checker<br/>§0 §B §G present?"}
        S3(["S3 Lead ruling<br/>one batched card a day"])
    end

    subgraph BUILD["Parallel build (§6)"]
        SCH["Scheduler<br/>conflict graph over touch sets<br/>hot-file locks, WIP cap"]
        B1["Builder 1<br/>own worktree / session"]
        B2["Builder 2<br/>own worktree / session"]
        B3["Builder N<br/>own worktree / session"]
        S5{"S5 factory:verify<br/>gates by path<br/>falsification trailer"}
    end

    subgraph SHIP["Review and integration"]
        S6["S6 Review<br/>fresh reviewer by risk class<br/>max 2 fixer rounds"]
        S7["S7 Merge train<br/>one CI run for N PRs<br/>bisect on red"]
        CI{"CI ci.yml<br/>~1.5 h"}
        S8{"S8 Bless station<br/>3 runs bit-identical<br/>region attribution"}
        DEV[("dev")]
        S9(["S9 Promotion<br/>release-manager: notes + version check<br/>weekly, lead merges"])
        MAIN[("main / production")]
    end

    subgraph OVER["Overseers (§7)"]
        DO["devops-engineer<br/>CI/CD health, flakes,<br/>critical path, proposals"]
        PO["factory-auditor<br/>token economy,<br/>automate recurring work"]
        FS["fleet-supervisor<br/>cloud workers alive,<br/>re-brief, re-queue, page"]
    end

    subgraph OBS["Observability (§8)"]
        EV[("receipts + label timeline<br/>+ Actions API + sessions")]
        DASH["factory dashboard<br/>SLOs and alerts"]
    end

    S1 --> S2 --> S2c
    S2c -- "missing" --> S2
    S2c -- "ok" --> S3
    S3 -- "ruled: slices filed" --> SCH
    SCH --> B1 & B2 & B3
    B1 & B2 & B3 --> S5
    S5 -- "red" --> SCH
    S5 -- "green + receipt" --> S6
    S6 -- "finding" --> SCH
    S6 -- "approved" --> S7 --> CI
    CI -- "red: bisect, culprit back" --> SCH
    CI -- "frame moved" --> S8
    S8 -- "bimodal: bug ticket" --> S1
    S8 -- "lead looked at crops" --> DEV
    CI -- "green" --> DEV
    DEV --> S9 --> MAIN

    IN -. "events" .-> EV
    BUILD -. "events" .-> EV
    SHIP -. "events" .-> EV
    EV --> DASH
    DASH -. "SLO breach" .-> DO
    DASH -. "weekly token report" .-> PO
    DO -. "CI change proposal (issue)" .-> S1
    PO -. "automation proposal (issue)" .-> S1
    DASH -. "worker stale / failed" .-> FS
    FS -. "re-brief / re-queue slice" .-> SCH

    class S3,S9 lead
    class S2c,S5,CI,S8 gate
    class S1,S2,SCH,B1,B2,B3,S6,S7,DO,PO,FS agent
    class EV,DASH obs
```

Yellow is the lead's, red is a gate, blue is an agent, green is observability. The overseers never merge or
change code themselves: each change they propose enters at S1 as an ordinary issue and runs the same line.

### 3.1 Stations

Each station has one input, one output, a gate and an owner. A work item is **one GitHub issue**, and its position on
the line is **one label** from the `factory:` set (§4). Its trace through the factory is that label's timeline (§8). No station reads anything but GitHub and the repo. That rule
is what lets a cloud worker pick up a slice without the Mac being awake.

### S0 Control (cross-cutting): owned by the PM

- **State on GitHub.** `cloud-queue.md` becomes a query: `is:open label:factory:ready-to-build lane:X`, ordered by
  a `prio:` label and then by issue number, never by `updatedAt` (P8). The PM's ledger stays local for rulings and
  preferences. Everything that drives work moves to labels and issue comments (P9).
- **WIP limits** per lane and per station: at most 1 slice in build per cloud worker, 3 Mac subagents, 1 Metal or
  Blender job, 1 bless in flight (that last one is already a protocol in HANDOVER §7).
- **The pacing governor** (P7): one script, `tools/factory/pace.mjs`. It reads the reset time (Wednesday 11:00Z) and
  the usage so far, which the PM passes privately as `--used` (never posted, never written to a file, never printed),
  and prints ONLY the decision and the builder cap, for example `pace: no-new-opus; builders: 1`. The decision compares
  the usage with a straight line to the reset: `stop-all` at 90% or more of the week, `no-new-opus` when usage is more
  than 5 points ahead of that line (both the lead's numbers, Q5), otherwise `ok`. The builder cap (Q7: 7, auto-lowered)
  is 7 when on, behind or ahead of pace while under the Opus limit, 1 when Opus is held, 0 when stopped (the lead raised
  it from 4 and set the ahead step to 7 on 15 Dec 2026). The cloud keepalive refuses to brief a new Opus task on `no-new-opus`.
  This is arithmetic, not judgement, so it can run on a schedule; only the decision may leave the PM's machine.
- **Metrics** (§8) go to the Actions run summaries and artifacts (no public board issue, the lead's ruling of 25 Nov),
  and the PM reads them into the private plan page once a day.

### S1 Intake: owned by the PM (triage), with a Haiku triage agent

- **Input:** a lead request, an audit finding, a bug report, a feedback triage (`/api/feedback`).
- **Output:** an issue filed through a new form, `.github/ISSUE_TEMPLATE/feature.yml`, with these fields: problem, who
  sees it, acceptance (observable), lane, area, **risk class** (below), budgets touched, and "needs a lead ruling?".
- **Gate:** the triage agent refuses `factory:triaged` without acceptance criteria and a risk class.
- **Risk class** decides the route. Paths are taken from the slice's expected diff:

| Class | Paths | Mandatory extras |
|---|---|---|
| R0 docs/data-only | `docs/**`, `data/locales/**`, release notes | lint + `validate:data`; review by Sonnet |
| R1 app/UI | `packages/app/**` | `validate:ui`, the i18n rules; CI `visual` |
| R2 render | `packages/render/**` | `render-vfx` builds; the bless station if a frame moves |
| R3 content | `data/missions/**`, `data/maps/**`, `data/units/**` | the campaign chain or `mission-author`, `playtest`, `balance` |
| R4 sim | `packages/sim/**`, `tuning.ts` | `sim-guard` reviews (Opus); `test:determinism`; the golden hash updated in the same commit with a reason |
| R5 server/money | `packages/worker/**`, `packages/economy/**`, migrations | Opus security review; budget pre-flight (D1 queries); deploy step in `deploy-steps.json` |
| R6 art | `art/**`, GLBs | Mac station only; `validate:meshes`; numbers approved by the lead before any render or Meshy call |
| R7 CI/factory | `.github/workflows/**`, `tools/ci/**`, `tools/factory/**` | `devops-engineer` reviews; the change's own CI run is the witness; a gate change carries its falsification |

### S2 Design: owned by `Plan` (Opus), or the campaign chain for R3

- **Output:** a spec plus a plan in today's shape (`docs/superpowers/{specs,plans}/`), with two new mandatory headings:
  - **§B Budgets pre-flight** (P4). It lists every hard budget the slice spends against, with today's reading and the
    slice's estimate: D1 queries per invocation (50), `MAX_STRUCTURES` (256), the mission JS heap (160 MiB, GH-1739),
    the 50 ms tick at 300 units, draw calls (+7 for the swarm and beam), texture memory per class, the CI job timeouts
    (130/140 min). A budget meter that exists (`perf:memory`, `perf:load`, the cron budgets in `gates`) is RUN here and
    its output pasted, not cited.
  - **§G Gate map and touch sets.** For each task: the files it will create or edit (its **touch set**), and the gates
    those paths require (S5's table). The scheduler (§6) uses the touch sets to decide what can build in parallel, and
    the build agent knows before it starts that it will need `test:determinism` or a bless.
- **Gate:** a Sonnet "spec checker" confirms that §0 (the spec checked against the code), §B and §G exist and cite
  real files. It is mechanical, so it is cheap.

### S3 Ruling: owned by the lead, brokered by the PM

- **Batching** (P5): the PM collects open questions into **one ruling card a day** in the PM's private plan page: each
  question with its recommended default and a deadline. A question with no answer by its deadline takes its default
  **only** where the lead has said in advance that the class may (for example R0 and R1 copy questions). R4, R5 and R6
  questions never default.
- **Hold placement:** "must happen before deploy" goes on the promotion checklist, and does not block the merge into
  `dev` (already the practice since 23 Nov; this makes it the rule).
- **Output:** `factory:ruled` → the PM cuts the plan into slices, one issue each, labelled `factory:ready-to-build`.

### S4 Build: owned by the lane's cloud worker, or the Mac station for R6

S4 runs in parallel wherever the touch sets allow it. §6 describes how the work is split and scheduled.

- **One worktree, one branch, one slice** (P6): `git worktree add ../wt-<issue> -b claude/gh<issue>-<slug> origin/dev`.
  A builder may be briefed with several RELATED slices (same area or `lock:`; the lead, 15 Dec 2026): each still gets
  its own branch, or a branch stacked on the previous one, and its own PR.
  Commits by pathspec. The worktree is removed after merge. Nothing is ever built in the shared tree.
- **Routing by risk class to a specialist** (`.claude/agents/`), with the plan's task list driving
  `superpowers:subagent-driven-development`. TDD for every combat-maths change (CLAUDE.md: "Combat maths requires
  tests").
- **Stacks are declared up front.** A plan that needs a stack says so in §G, and every slice in it carries the same
  `train:<name>` label from the start (S7 merges them as one).

### S5 Local verify: one command, owned by the build agent

`pnpm factory:verify` (new, `tools/factory/verify.ts`) reads `git diff --name-only origin/dev...HEAD` plus
`git status --porcelain -uall` (a new file is invisible to `git diff`, CLAUDE.md), maps every path to its gates through
**one data table**, `tools/factory/gate-matrix.json`, and runs them in order, cheapest first, stopping at the first red:

| Path glob | Gates |
|---|---|
| `**/*.ts` | `pnpm lint`, `pnpm typecheck` |
| `packages/sim/**` | `pnpm test --filter @lions/sim`, `pnpm test:determinism` |
| `data/**` | `pnpm validate:data` |
| `packages/app/src/ui/**` | `pnpm validate:ui` |
| `data/missions/**`, `data/maps/**` | `pnpm playtest -- --mission=<touched>` |
| `data/units/**`, `tuning.ts` | `pnpm balance` |
| `art/meshes/**` | `pnpm validate:meshes` (Mac only; refuses on a cloud worker) |
| anything touched | the colocated `*.test.ts` of each touched file |

It refuses to run `ui:routes`, `ui:shots` and `golden-baseline` (house rule). It prints a receipt (gates, durations,
sha), and the PR body carries that receipt. It also refuses when the diff adds a test or gate file and the commit
messages carry no falsification line (a `Falsified:` trailer that names the mutation and the red output). That is
the casebook rule made mechanical.

**Its own falsification** (it ships with it, per CLAUDE.md): delete the `packages/sim/**` row from the matrix and show
that a sim diff then runs no determinism check. Separately, add a test file without a `Falsified:` trailer and show
the refusal.

### S6 Review and the event-driven steward

- **Reviewer:** today's fresh, delta-only reviewer per PR, with the model set by risk class (Opus for R4, R5 and
  infantry R6; Sonnet otherwise). Findings go back to a fixer, at most **2 rounds**. A third round escalates to the PM
  with the diff of the disagreement.
- **The steward becomes event-driven** (P3). It subscribes to each PR's activity (`subscribe_pr_activity`) when the PR
  opens. A green CI event plus an APPROVE becomes a merge **within minutes**. A heartbeat scheduled task (every 60
  min, the long fallback) lists green open PRs into `dev` that it has reviewed and LABELS any it missed with
  `factory:approved`. The steward never merges: only `lions-gatekeeper` merges (§0, step 2). The PM's idle-worker check reads the heartbeat's last comment and pages the lead if it is
  older than 2 h.
- **Merge order** is the train order or the issue order, never `updatedAt` (P8).

### S7 The merge train: owned by the steward

This is the biggest saving (P1). A run of CI costs about 1.5 h whether it carries one PR or six.

- PRs labelled `factory:approved` that share a `train:<name>` label, or any approved R0 to R2 PRs that touch disjoint
  paths, are merged in order into a throwaway branch `train/<date>-<n>` from `origin/dev`. That branch gets **one** CI
  run.
- **Green:** each PR is merged into `dev` in order (merge commits, so each PR's history stays). The train branch is then
  deleted.
- **Red:** the train is bisected by halves, with one CI run per half, so a 6-PR train finds its culprit in at most 3
  more runs. The culprit goes back to S4, and the rest re-enter the next train.
- **Exclusions:** an R4 sim PR rides alone if it moves the golden hash, since two hash moves cannot be told apart. So
  does an R2 PR that moves a frame, because a bless must name one commit. A bot bless PR never rides.
- A `GITHUB_TOKEN` push starts no `ci.yml` run, so the train branch is pushed by the steward's own credentials, never
  by a workflow. No empty commits, and no close-and-reopen.

### S8 The bless station: owned by the steward, with the lead's eye

P2 makes a bless the most dangerous step in the line. Three rules, all mechanical:

1. **Three runs, bit-identical, before any bless.** The bless workflow captures each scenario three times on fresh
   pages. If the three disagree, it refuses and reports the scenario as **bimodal**. That is a bug to fix (CLAUDE.md),
   never a band to widen.
2. **Attribution.** The diff report names the screen region every changed pixel falls in: the minimap box, the HUD,
   or the world. A change only in the minimap box is flagged, because three of this month's false reds lived there.
3. **Cropped evidence.** The bless PR body embeds cropped before/after/diff panels of each changed region at 1:1, not
   thumbnails (P8). The lead looks at the crops, then merges.

### S9 Promotion and release notes

The weekly `promotion-pr` workflow, the deploy-steps checklist, the main-green rule, and the lead's merge and deploy
stay as they are. The factory adds the week's §8 metrics line to the body. It also turns release notes from a
promotion-time batch into a step every PR carries.

**Today (GH-1622, `docs/agent-notes/release-notes.md`).**
- Player-facing notes are drafted on `dev` in `data/release-notes/next.json`, in three sections: `units`, `rules`,
  `fixes`.
- `validate:data` runs a filter gate on the wording (`tools/validate_release_notes.mjs`: no ids, PR numbers, paths, or
  admin or telemetry talk).
- The lead approves the wording inside the promotion PR.
- The release step on `main` renames the file to `v<X.Y.Z>.json`, publishes the GitHub release
  (`tools/ci/release-notes-md.mjs`) and feeds the in-game panel.

**What hurts.**
- `next.json` is a hot file: 23 commits in November. Some PRs add their entry as they land (PR 1723, PR 1735,
  PR 1737), and the rest are reconstructed at promotion time from `git log` over the whole range. The open promotion
  PR (PR 1747) carries 91 PRs.
- After every release, `main` must be merged back into `dev` with a merge commit **before** anyone edits `next.json`,
  or the next promotion conflicts on the file. Today that back-merge is a manual step.
- Nothing stops a player-facing PR from landing with no entry. It is caught, or missed, at promotion time.

**The factory's release-notes step:**

| Where | What happens | Gate |
|---|---|---|
| S4 build | The builder writes the note **while the context is warm**: a fragment `data/release-notes/next.d/GH-<issue>.json` with the same three sections and the same schema, holding only this PR's entries. A PR with no player-facing change says so in its body: `Release-notes: none (<docs \| tests \| ci \| tooling \| flagged-off \| never-shipped regression>)` | — |
| S5 verify | `factory:verify` refuses a PR that touches a player-facing path (`data/units/**`, `data/missions/**`, `data/maps/**`, `packages/app/src/**`, `packages/sim/**`, `packages/render/**`, `en.json`) and has neither a fragment nor a `Release-notes: none` line. The filter gate runs on the fragment | falsification: a `data/units/` change with no fragment must go red |
| S6 review | The reviewer checks that the entry says what changed **for the player**, in game words, one fact per line. It also checks that a `none` claim is true, for example a feature behind a closed flag | part of the delta review |
| S9 promotion | `promotion-pr.yml` folds every fragment in `next.d/` into a preview and prints it in the PR body, grouped by section, with each entry's source PR. **The lead approves or rewords it there**, as today | the lead |
| Release on `main` | The release step folds `next.d/*` into `v<X.Y.Z>.json` and deletes the fragments on `main` in the bump commit. It then publishes the GitHub release and the in-game panel as today | `release-notes-md.mjs` |
| After the release | The steward opens and merges the `main` → `dev` back-merge PR (merge commit, never a squash) **on the release event**, not from memory. A conflict pages the PM | the release event |
| Long form | **Deferred to wave 3** with `community-manager` (§9.5). Until then the release manager prepares the GitHub release text, and the lead writes any Steam, devlog or Discord post from it | the lead |

**Why fragments remove the conflict.** Each PR adds a file of its own, so two PRs never edit the same lines. Because
`dev` never edits a shared `next.json`, the back-merge has no file to collide on. It is still made, but it can no
longer block drafting. This is a schema and release-step change to GH-1622's design, so it waits for the lead (§11,
question 8).

**Who runs this step:** the `release-manager` agent (§9.6). It owns the fold preview, the wording draft, the coverage
count and the cross-board version check after every release.

**What the dashboard tracks (§8.3).** Release-note coverage: player-facing PRs with a fragment, divided by all
player-facing PRs, target 100%. The lead's rewording rate: entries changed at promotion, divided by entries, which is
the quality signal for the builders' wording. And back-merge lag: release published to back-merge merged, alerting at
over 2 h.

---

## 4. The state machine (labels)

```
factory:intake → factory:triaged → factory:designing → factory:awaiting-ruling → factory:ruled
  → factory:ready-to-build → factory:building → factory:verifying → factory:in-review
  → factory:approved → factory:on-train → (merged; label removed) 
side states: factory:blocked (names its blocker in a comment), factory:parked (existing `parked`)
```

- **Issue status, alongside the state** (the lead's rule, 27 Nov 2026): `status:in-progress` on an issue being worked
  and on one whose PR is merged to `dev` but not on `main`; `status:done`, with the issue closed, only once the change
  reaches `main`. A `dev` merge closes nothing. `factory-promote-status.yml` (`tools/factory/promote-status.mjs`) flips
  it on every push to `main`, for each issue a PR body closes (`Closes GH-NNN`), and lists any PR with no closing line
  for a flip by hand. The queue skips a slice that carries either status.

- Exactly one `factory:` label per issue or PR is the rule. `factory-labels.yml` is a create-and-update sync of the label
  set from `.github/factory-labels.json`; enforcing a single state label (and commenting when a station moves an item, so
  the issue timeline **is** the audit trail) is not built.
- A PR inherits the issue's lane, area and risk class through `Closes GH-NNN` in its body, parsed by the same
  workflow.
- The title prefixes `HOLD FOR LEAD` and `NEXT RELEASE` stay. `factory:awaiting-ruling` is the label form of the
  first, so a query can count the lead's queue.

---

## 5. Who runs which station

| Station | Owner | Model | Where |
|---|---|---|---|
| S0 control, S1 triage, S3 broker | PM | Opus for judgement, Haiku for triage | Mac (PM), plus a cloud scheduled task for the governor and metrics |
| S2 design | `Plan` / campaign chain | Opus | cloud |
| S2 spec checker | `content-validator` style | Haiku or Sonnet | cloud |
| S4 build | lane worker + specialist agent | Sonnet (Opus for R4) | cloud; R6 on the Mac |
| S5 verify | the build agent | — (a script) | wherever the build ran |
| S6 review | the steward's reviewer sub-agent | by risk class | cloud |
| S6 steward, S7 train, S8 bless | RL worker (the steward) | Sonnet; Opus for a bimodal diagnosis | cloud |
| S9 promotion | the lead | — | — |
| CI/CD oversight (§7.1) | `devops-engineer` (new agent) | Sonnet; Opus for a root cause | cloud, scheduled and on alert |
| Process and token audit (§7.2) | `factory-auditor` (new agent) | Sonnet, with Haiku for the counting | cloud, weekly after the usage reset |
| Cloud worker health (§7.3) | `fleet-supervisor` (new; mostly a script) | a script; Sonnet only to diagnose | a cloud scheduled task, a fresh session each run |
| Release notes and version alignment (§9.6) | `release-manager` (new agent) | Sonnet; the alignment check is a script | cloud, at each promotion and each release |

The lane workers keep their lanes (§1.2). The change is that each pulls its next slice by query instead of waiting
for a brief, and a brief becomes only "start pulling".

---

## 6. Parallel build

Yes, the build can run in parallel, and it should. Today a plan's tasks run one after another inside one session.
For example, the accounts A3 plan is 11 tasks in 4 waves, estimated at about 5 agent-days. Its tasks are already
grouped in waves, and the tasks inside a wave mostly touch different files. Nothing in the repo forbids parallel
builds. What makes them unsafe today is the **shared working tree** (P6) and **hot files** that every slice edits.

### 6.1 Two levels of parallelism

| Level | Unit | Runs on | Isolation | Cap |
|---|---|---|---|---|
| **Across lanes** | a slice (one issue, one PR) | an ephemeral cloud builder session per slice (`create_session` from `origin/dev`), or a lane worker | its own container and clone, so it cannot race on the git index | the pacing governor's WIP number, default 7 builders |
| **Inside a slice** | a plan task in the current wave | sub-agents of the slice's builder (the Agent tool with `isolation: worktree`, or a `Workflow` fan-out when the lead has opted into one) | one git worktree per task | 3 on the Mac (today's rule), 4 in a cloud builder |

The dispatcher exists (`tools/factory/dispatch.mjs`, step 10) and is **off by default**. `planDispatch` only plans: it
picks up to the pace cap minus the open `factory:building` issues, round-robin across lanes, never two slices that share a
`lock:*` (nor one whose lock a building issue holds), and R6 slices only on the Mac, one at a time. It starts nothing
in either mode (no `child_process`, no session spawn); switching real builders on is the lead's decision.

The slice's builder integrates its own tasks. It merges each task branch into the slice branch in wave order, runs
`factory:verify` once on the result, and opens **one** PR. CI cost stays one run per slice, and the merge train (S7)
then shares that run across slices.

```mermaid
flowchart TB
    P["Plan with waves<br/>each task declares a touch set"] --> G["Scheduler builds a conflict graph<br/>edge = shared file or shared lock"]
    G --> W1["Wave 1"]
    W1 --> T1["Task A<br/>worktree A"] & T2["Task B<br/>worktree B"] & T3["Task C<br/>worktree C"]
    T1 & T2 & T3 --> I1{"integrate wave 1<br/>merge in order, run verify"}
    I1 -- "conflict / red" --> R["re-run the one task<br/>on the integrated branch"]
    R --> I1
    I1 -- "green" --> W2["Wave 2 (depends on wave 1)"]
    W2 --> T4["Task D"] & T5["Task E (holds lock: en.json)"]
    T4 & T5 --> I2{"integrate wave 2"}
    I2 --> PR["one PR per slice, then S6 review, then S7 train"]
```

### 6.2 The scheduler's rules

1. **Touch sets come from the plan** (§G). Two tasks may run at the same time only if their touch sets are disjoint and
   neither one holds a lock the other needs.
2. **Hot files take a lock.** This list is measured, not guessed. These were the most-edited paths on `dev`,
   1 to 24 Nov 2026 (229 non-merge commits):

   | File | Commits | Treatment |
   |---|---|---|
   | `packages/app/src/main.ts` | 35 | lock; one slice at a time edits it |
   | `docs/agent-notes/shell-and-ui.md` | 31 | append-only section per slice; merge the sections at integration |
   | `packages/app/src/i18n/en.json` | 28 | lock, plus a sorted-keys check so that two additions merge cleanly |
   | `data/release-notes/next.json` | 23 | **fragments**: each PR writes `data/release-notes/next.d/GH-<issue>.json`, folded at promotion and at release (S9; a schema change, for the lead) |
   | `tools/validate_data.mjs` | 21 | lock |
   | `package.json` | 18 | lock (scripts) |
   | `.github/workflows/ci.yml` | 16 | owned by `devops-engineer` (§7.1); R7 only |
   | `packages/render/src/three/ThreeRenderer.ts` | 11 | lock (already a protocol: "one lane at a time") |
   | `packages/sim/src/determinism.test.ts` golden hash | — | lock: **one hash move per train**, since two moves cannot be told apart |

   A lock is an issue label, `lock:<name>`, on the slice that holds it, so any station can see it with a query.
3. **Tests in parallel with code.** For combat maths and the other TDD paths, one sub-agent writes the failing tests
   from the spec while another writes the implementation. The integrator runs the tests against the implementation, and
   it checks that each test goes red against the unmodified `origin/dev`. That is the falsification rule, met for free.
4. **Review overlaps the build.** S6 reviews wave 1's integrated diff while wave 2 builds. Findings arrive while the
   builder's context is still warm.
5. **The Mac stays serial where the hardware is serial.** Metal checks, Blender and Meshy run one at a time. The
   scheduler queues R6 work on the Mac and never offers it to a cloud builder.

### 6.3 What it buys, and what it costs

- **Wall clock** for a slice goes from the sum of its tasks to the sum of each wave's longest task. For a 4-wave plan
  with 2 to 4 tasks per wave, that is roughly a 2x to 3x shorter build. The real figure goes on the dashboard (§8),
  measured on the first three plans run this way. It is not promised here.
- **Tokens go up a little.** Each parallel builder loads its own context, and `CLAUDE.md` alone is 62.5 KB (about 15
  to 16k tokens) for every session and every sub-agent. The `factory-auditor` (§7.2) watches tokens per merged PR,
  and the governor lowers the WIP cap when pace runs ahead.
- **CI does not go up.** It is still one run per slice, and the merge train shares runs across slices.

---

## 7. The overseers: CI/CD, tokens, the cloud fleet, and who owns what

Each is a `.claude/agents/*.md` definition in the existing format (name, description, tools, model). The first two are
**report-and-propose only**: they open an S1 issue (risk class R7) with the evidence and a recommended change. The
third may also nudge and re-brief workers, within the limits in §7.3. None of them merges. They never touch production, secrets, `wrangler` or a threshold. They never edit `CLAUDE.md`, which
stays the lead's.

### 7.1 `devops-engineer`: CI/CD oversight

**Why:** four of the ten pain points (P1, P2, P3, P8) are CI/CD problems. `ci.yml` was the sixth most-edited file this
month (16 commits), and nobody owns it. The `gates` and `visual` jobs run against 130- and 140-minute timeouts, and
nothing notices a run that hangs short of them or never starts.

| Trigger | What it does |
|---|---|
| Daily, and on any red `ci` run on `dev` or `main` | Root-causes the red: a flake, a real break, the runner, a cache miss or a quota. It posts the cause on the PR, or in the Actions summary and the `ci-watch.md` artifact (read by the PM into the private page), with the run link and the failing step |
| An SLO breach from the dashboard (§8.3) | Investigates that SLO: the steward heartbeat, a run near its timeout, the artifact quota, a bimodal scenario |
| Weekly | A **CI health report**: per-job and per-step p50 and p90 durations, the critical path, the flaky-test list (the same sha with different outcomes), cache hit rates (Playwright, Blender), timeout headroom, Actions minutes, artifact storage |

**No stuck CI.** A stuck run costs more than a red one: it holds a runner and a merge slot, and it reports nothing.
`job-timeouts.test.ts` (GH-1409) already guarantees that every job has a `timeout-minutes`, so nothing can run to
GitHub's 6-hour default. It also records the measured worst cases, the slowest of 20 runs on 19 Nov: `gates` 81 min,
`visual` 93, `visual-backends` 44, `visual-parity` 35, `memory` 23. A timeout only ends a hang at 130 or 140 minutes,
and it says nothing about runs that never start. The `devops-engineer` owns a **CI watchdog**: a script,
`tools/factory/ci-watch.ts`, run every 15 minutes by the same cloud scheduled-task mechanism as the fleet supervisor.

The watchdog ships as stage 1, comment only (`tools/factory/ci-watch.mjs`, a scheduled GitHub Action). The cancel and the single
re-run of Q14 are a later switch-on. The scheduled workflows (the watchdog and the weekly report) run only from the default
branch `main`, so they start after the promotion that carries them, and they run `main`'s copy.

| Stuck shape | How it is seen | What happens |
|---|---|---|
| **Hung job**: past its measured p90 × 1.3 with no step finishing in 20 min (the 40-minute hang from an unexited harness, CLAUDE.md "Harness scripts must EXIT") | Actions jobs and steps API | it names the step on the PR; **it cancels the run** once it passes its p95 × 1.5 with no step progress, then **re-runs it once** |
| **Queued, never started**: a run `queued` for more than 15 min | Actions runs API | it reports runner availability and Actions minutes; it never re-queues in a loop |
| **Never triggered**: a PR whose head has no `ci` run, typically a bot PR opened with `GITHUB_TOKEN` | the PR's check suites | it reports to the steward. It **never** pushes an empty commit or closes and reopens the PR (house rule) |
| **Required check never reports**: a skipped job that does not report success | branch protection against the check runs | a ticket to fix the workflow (R7) |
| **Re-run loop**: the same sha re-run 3 or more times | runs API | it stops re-running, opens a flake ticket with the outcomes, and pages the PM |
| **Cancelled by concurrency** and never re-queued (the `ci-pr-<n>` / `dev-push` groups cancel in progress) | runs API | it reports. A newer run on the same group is the normal case and is ignored |

The cancel and the single re-run are the only write actions any overseer takes on CI, and they need the lead's
standing permission (§11, question 14). The SLO is in §8.3: **no run in progress past its job's p95 × 1.5**.

**What it proposes, ranked by CI hours saved.** These are starting candidates from what is visible today:
- **Shard `gates`.** Vitest over about 1,560 files runs in one job. A 3- or 4-way matrix brings the critical path
  under `visual`.
- **Widen the `changes` filter.** Today it gates only `determinism` (`dorny/paths-filter`, `sim:` only). With it
  widened, a docs-only or data-locale-only PR can skip `visual` and `memory`. The skipped job still reports success,
  so required checks stay satisfied.
- Run the train (S7) and the bless's three captures (S8) in parallel matrix legs.
- Turn each flaky test into a ticket with its seed and its two outcomes. A test is never quarantined to get green
  (house rule).

**Tools:** Read, Grep, Glob, Bash (`gh api` for the Actions runs, jobs and steps), Skill. **Model:** Sonnet, with Opus
for a root cause that spans more than one job.

### 7.2 `factory-auditor`: the process and token economist

**Why:** a lot of the factory's token spend is recurring work that looks the same every time: the cloud keepalive
every 30 to 60 minutes, the 4-hourly idle-worker check, the daily plan-artifact rebuild, the daily 7-gate PR check
(58 minutes on 24 Nov), HANDOVER rewrites, release-notes drafting, and briefs that re-paste the house rules. Pacing has
already forced a hold (P7).

**Trigger:** weekly, the day after the Wednesday 11:00Z reset, plus on demand.

**What it reads:** the slice receipts (§8.1: tokens, model and duration per station), the transcripts of the
recurring sessions (`list_events` with `kinds: ["assistant","result"]`), and the schedule of every scheduled task.

**What it produces:** a ranked list, one line per recurring task. Each line gives the tokens per week, how
deterministic the task is, and the recommended move from this ladder, cheapest first:

| Rung | Move | Example here |
|---|---|---|
| 1 | **Script it: zero tokens.** If an LLM is just reading GitHub and formatting the result, make it a `gh api` + Node script, or a GitHub Action | the keepalive's "which worker is idle and what is next in the queue" is a query (S0); the plan-artifact rebuild becomes a render from the dashboard data; `promotion-pr.yml` already proves the pattern |
| 2 | **Template the brief.** Point to files, not pasted text | a brief says "house rules: CLAUDE.md §House rules", not the rules re-typed |
| 3 | **Downgrade the model** | the triage, the counting and the label moves go to Haiku; PR checks go from Opus to Sonnet |
| 4 | **Cut the context** | a role-scoped context per agent instead of all of `CLAUDE.md`'s ~16k tokens (a proposal for the lead, since `CLAUDE.md` is the lead's); skills loaded on demand |
| 5 | **Cache and batch** | a stable prompt prefix for the recurring briefs, so prompt caching hits; several checks folded into one session turn |
| 6 | **Stop doing it** | a check whose output nobody read in two weeks, which the dashboard shows |

Each proposal states its saving in tokens per week, measured from the receipts, and arrives as an S1 issue. Once it
lands, the next weekly report shows the measured saving next to the estimate. An estimate that is never checked
against a measurement is a gate that cannot fail.

**Tools:** Read, Grep, Glob, Bash, Skill, and read-only session tools (`list_sessions`, `list_events`). **Model:**
Sonnet, with Haiku sub-agents for the counting.

### 7.3 `fleet-supervisor`: keeping the cloud workers working

**Why:** today nobody owns this outright.
- The PM's cloud keepalive (every 30 to 60 min) and idle-worker check (every 4 h) are `CronCreate` loops in a session
  on the lead's Mac, so they run only while that Mac and that session are up.
- The steward's own check-ins "sometimes don't fire", and green PRs then wait 2 to 10 h (P3).
- A worker can sit at `blocked` on a question nobody sees. One did on 11 Nov: "RL cloud bot", waiting on "which do you
  want...". A worker can also die mid-turn (`connection_status: disconnected`), or end a turn with an error
  (`status_bucket: failed`) while `status` still reads `idle`.

**What it watches**, every 30 minutes, from read-only session and GitHub reads:

| Signal | Source | Healthy when |
|---|---|---|
| Each worker's state | `list_sessions` (`status_bucket`, `updated_at`, `post_turn_summary.needs_action`) | not `failed`; not `blocked` for more than 30 min; not idle while it holds a `factory:building` slice |
| A worker that died mid-turn | `list_sessions` with `children: true` (`connection_status`) | never `disconnected` |
| Model fallback | `get_session` (`configured_model` against `last_served_model`) | the same model, or a fallback that is logged |
| Scheduled tasks | `list_triggers` (`last_run.status`, `next_run_at`) | the last run `SUCCEEDED` and the next one is due |
| Orphaned work | issues in `factory:building` whose session is idle, archived or gone | none |
| The steward's heartbeat | its heartbeat comment (§S6) | under 2 h old |
| Environment trouble | the worker's last events: a proxy refusal, a full disk, a missing tool | none repeated |

**What it may do on its own** (each action is logged in the PM's private plan page):
1. Send the worker a resume message ("continue from where you left off; your slice is GH-NNN").
2. Re-brief an idle worker with the next slice from the GitHub queue (S0). This replaces the PM's keepalive loop.
3. Move an orphaned slice to `factory:blocked` with the reason, or back to `factory:ready-to-build` for another
   builder.

**What it only escalates** (a push notification to the lead and a line on the private plan page): a worker that stays
`failed` or `disconnected` after two resumes; a `blocked` worker whose question needs the lead; any environment
change (network, credentials, setup script), which needs the user's own approval anyway; archiving a session
(proposed, never done unasked); a model fallback on an Opus-only task (R4, R5).

**Built as a script first** (rung 1 of §7.2): `tools/factory/fleet.ts` reads the signals and decides from rules. A
model turn is spent only when an anomaly needs judgement, such as reading a stuck worker's last events. It runs as a
**cloud scheduled task that starts a fresh session each time**, so a dead worker can never take its watchman with it,
and the Mac does not have to be awake.

**Who watches the watcher.** Two independent paths. The collector's SLO check (§8.3) alerts when the supervisor's
heartbeat is over 1 h old, and the PM's Mac loop checks the same heartbeat while the Mac is on. The supervisor in turn
watches the PM session, the steward and the collector's scheduled task.

### 7.4 Who owns what

**R** does the work, **A** answers for the outcome (one per row), **C** is consulted, and **I** is informed.

| Responsibility | Lead | Producer (PM) | Steward | `devops-engineer` | `factory-auditor` | `fleet-supervisor` | `release-manager` |
|---|---|---|---|---|---|---|---|
| **Token optimization** | sets the weekly budget; approves context cuts to `CLAUDE.md` (C) | **A**: enforces the pacing governor and WIP caps | I | — | **R**: measures tokens per station and task, proposes automations, checks the saving landed | I | — |
| **Cloud workers working** | I (paged on escalation) | **A**: owns the roster and the queue | R: its own heartbeat | C: CI-side causes | — | **R**: watches, resumes, re-briefs, re-queues, pages | — |
| CI/CD health | I | A | C | **R** | — | — | — |
| Merges into `dev` | I | A | **R** | — | — | — | — |
| Release notes and version alignment | approves the wording (C) | A | R: the back-merge | — | — | — | **R** |
| Promotion to `main` and deploy | **A + R** | C | — | — | — | — | C: readiness checklist |
| Visual blesses | **A**: looks at the crops | C | R: dispatches | C: bimodality | — | — | — |
| Rulings | **A** | R: batches and brokers | — | — | — | — | — |
| Stale agent definitions | I | A | — | — | **R**: the weekly agent-file check (§9.5) | — | — |

So the two questions have one answer each:
- **Token optimization:** the `factory-auditor` does the work, the producer answers for staying inside the budget, and
  the lead sets the budget.
- **Cloud instances working:** the `fleet-supervisor` does the work, the producer answers for it, and the lead is paged
  only when the supervisor cannot fix it in two tries.

---

## 8. Observability

The factory needs the same three things a production service has: **events** (what happened), **traces** (one work
item's path through the stations), and **metrics with SLOs and alerts**. It can get all three without a new server,
and without touching the game's production telemetry (`/api/events`, D1, `/stats`). That telemetry belongs to the
game, and agents stay out of production (house rule).

### 8.1 Signals: where each comes from

| Signal | Source | Cost |
|---|---|---|
| **Traces:** a work item's path | The issue's **label timeline**. GitHub's timeline API records every `labeled` event with a timestamp, so each `factory:*` transition is the end of one span and the start of the next. The issue number is the trace id, and a PR links to it through `Closes GH-NNN` | free; it already exists once labels are used |
| **Slice receipts:** tokens, model, duration, gates run, rework rounds | A fenced `factory-receipt` JSON block, written by each station into the PR body (S5) or as a PR comment (S6, S7, S8). The schema is `data/schemas/factory_receipt.schema.json` | a few lines per station |
| **CI timings and flakes** | The Actions API: runs, jobs and **steps** (`started_at` and `completed_at` per step), plus a vitest JSON reporter artifact for per-test outcomes | one reporter flag in `gates` |
| **Worker health** | `list_sessions` (`status_bucket`, `post_turn_summary`, `updated_at`) and each steward heartbeat comment | free |
| **Usage and pace** | the governor's reading (S0), stamped at each receipt | free |

### 8.2 The pipeline: collect, store, show

```mermaid
flowchart LR
    A["label timeline<br/>(GitHub)"] --> C
    B["factory-receipt blocks<br/>(PR body / comments)"] --> C
    D["Actions API<br/>runs, jobs, steps, test JSON"] --> C
    E["sessions + heartbeats"] --> C
    C["collector<br/>scheduled, hourly<br/>tools/factory/collect.ts"] --> S[("dashboard data<br/>artifact database")]
    S --> V["factory dashboard<br/>(claude.ai artifact)"]
    S --> F["Actions summary + artifact<br/>(read by the PM)"]
    S --> AL{"SLO check"}
    AL -- "breach" --> N["push notification to the lead<br/>+ issue comment<br/>+ devops-engineer brief"]
```

- **The collector** is a plain script (rung 1 of §7.2: no tokens). It runs as an hourly scheduled task, and
  recomputes everything from GitHub, so a lost hour loses nothing. GitHub stays the source of truth, and the store is
  a cache.
- **The store and view** is a private claude.ai dashboard artifact with its own small database. It is shareable with
  the lead and nothing else. The Actions summaries and artifacts (7 days) carry the raw reports; the PM reads them into the private page.

### 8.3 Metrics, SLOs and alerts

Each metric is computed with an explicit filter written next to it (P8). Its first commit shows it reading a known
value: it is run against last week's PRs and compared with a hand count of three of them.

| Metric | Definition | Today (to measure) | SLO, alert when breached |
|---|---|---|---|
| Lead time | issue `factory:ruled` → PR merged into `dev` | — | report only |
| Green-to-merge wait | last required check green → merged (P3) | 2–10 h reported | **p90 < 30 min** |
| Steward heartbeat age | now − last heartbeat comment | — | **< 2 h** |
| Fleet health | workers `failed`, `disconnected`, `blocked` > 30 min, or idle while holding a slice (§7.3) | not measured; found by PM nudges | **0** after two resumes, else page the lead |
| Supervisor heartbeat age | now − the `fleet-supervisor`'s last heartbeat | — | **< 1 h** (the watcher is watched) |
| Version alignment | `pnpm release:align` lines that are not aligned (§9.6) | not measured | **0** after each release |
| CI hours per merged PR | sum of `ci.yml` run minutes ÷ PRs merged (P1) | ~1.5 h+ | trend; the target is set after F3 |
| CI timeout headroom | the slowest job's p90 ÷ its `timeout-minutes` | `gates` 130, `visual` 140 | **< 85%** |
| Stuck CI | runs past their job's p95 × 1.5 with no step progress, or queued > 15 min, or a PR head with no `ci` run (§7.1) | not watched | **0**; the watchdog cancels and re-runs once, then pages |
| Flaky tests | tests with two outcomes on one sha, per week | — | any new one opens a ticket |
| Review rework rate | PRs with ≥1 fixer round ÷ PRs reviewed | — | report only |
| Lead queue | open `factory:awaiting-ruling` items (P5) | 13 of 17 at peak | **< 6**, or the daily card goes out early |
| Bimodal scenarios | bless refusals for disagreeing runs (P2) | 3 this month | any one opens a ticket |
| Main red share | `tools/src/ci/main-red-share.ts --days=7` | exists | **< 3%** (the GH-1409 target) |
| Budget surprises | PRs that raised a hard budget after design (P4) | 3+ this month | any one goes back to S2 |
| Tokens per merged PR | sum of the receipts ÷ merges, by risk class | — | trend; `factory-auditor` input |
| Pace | the governor's reading against the straight line to the reset (P7) | ahead of the line in the week it was eyeballed | **> 5 ahead**: no new Opus tasks |
| Release-note coverage | player-facing PRs with a fragment ÷ player-facing PRs (S9) | not measured; entries are added at landing or reconstructed at promotion | **100%**; a miss is a verify bug |
| Release-note rewording | entries the lead changed at promotion ÷ entries | — | report only (wording quality) |
| Back-merge lag | release published → `main` → `dev` back-merge merged | manual today | **< 2 h** |
| Parallel speed-up | a slice's wall clock ÷ the sum of its task durations (§6.3) | — | report only |

---

### 8.4 Did each step do its job? Goals, checks and the truth that arrives later

Every station has a **contract** with four parts:
1. its **goal**, stated so it can be measured;
2. an **in-station check**, run before the work leaves the station;
3. a **downstream truth signal**: a later station, or the player, finds out whether the work was really right;
4. an **escape**: the check passed, but the truth signal says it should not have.

The in-station check proves the work looks right. Only the truth signal proves it was right, and an escape is the
measure of how good the check is.

| Station | Goal | In-station check | Downstream truth signal | An escape is |
|---|---|---|---|---|
| S1 intake | a ticket a builder can act on | the form's required fields, the triage agent | S2 can write a spec without asking | a spec that had to go back for missing facts |
| S2 design | a plan that survives contact with the code and the budgets | the spec checker (§0, §B, §G present) | the slice's actual touch set, budget readings and estimate | a budget raised after design (P4); a touch set off by more than 30%; an estimate off by more than 2× |
| S3 ruling | a decision that holds | the lead's answer on the card | nothing reopens it | a ruling reversed within 14 days |
| S4 build | the acceptance criteria met | the builder's own tests, TDD | S5, S6, CI | — (S4's escapes are counted at S5 and S6) |
| S5 verify | nothing red reaches CI that a local gate could have caught | `factory:verify` | the CI result on the same sha | CI red on a gate the matrix should have run locally |
| S6 review | no defect reaches `dev` | the reviewer's verdict | CI, later bugs traced to the PR (`git blame` on the fix), `dev` red | a bug traced to an approved PR within 30 days |
| S7 train | merged without breakage | one green CI run | `dev` stays green after the merge | `dev` red after a green train |
| S8 bless | a baseline that is right and stable | three bit-identical runs, the lead's look at the crops | the next PR runs against it | a scenario that flips within 7 days of a bless |
| S9 release | aligned, with honest notes | `release:align`, the coverage count | the lead's rewording, player feedback | a misaligned surface after release; a shipped change with no line |
| Overseers | the factory itself improves | their reports | the next week's metric | a proposed saving that did not land |
| Technical art (§9.7) | realistic visuals and effects with a wow, readable and in budget | the realism checks against the skills' tables, the readability scorecard, the cost row | the lead's wow review of the hero-moment capture; later, player reactions | a "no" or "not yet" from the lead after every check passed |

Every receipt (§8.1) records the in-station result. The collector joins it with the truth signal when that arrives,
which can be days later, and computes each station's **first-pass yield** and **escape rate**. Both go on the
dashboard as one row per station.

### 8.5 How each step learns for next time

The repo already has the pattern. `docs/agent-notes/falsification-casebook.md` turned nine checks that could not fail
into a list of seven shapes that every new check is held against. The factory generalises it to every station:

1. **Every escape gets a short post-mortem**, written by the station's agent as an issue comment: what the check
   missed, why, and the smallest change that would have caught it. This is blameless and factual.
2. **The fix goes where the next run will read it.** It changes the station's check where it can be mechanical: a
   gate-matrix row, a verify rule, a spec-checker heading, a reviewer checklist line, a budget meter. Otherwise it
   becomes one line in the station's **playbook**, `docs/agent-notes/factory/<station>.md`, which the station's agent
   reads at start, exactly as agents read the casebook today.
3. **A mechanical fix beats a playbook line.** Each playbook line carries the escape that caused it and the date. The
   `factory-auditor` prunes it once a mechanical check covers it, or after 60 days with no repeat. That keeps the
   playbooks short, and their token cost visible.
4. **A weekly retro** goes to the PM's private plan page, after the usage reset, written by the `factory-auditor` from the
   receipts. It lists each station's yield and escape rate against last week, the top three escapes, what changed
   because of them, and whether last week's changes moved the numbers. A change that did not move its number is
   reverted or rethought, never kept on faith.
5. **Agent definitions learn too.** When an escape traces to an agent's instructions (as with the three stale agents
   of §9.5), the fix is an edit to the `.claude/agents/<role>.md`, made through S1 like any other change.

This is the factory's version of the repo's own rule. A green check is evidence about the check until someone has
watched it go red, and an escape is the moment someone watched it go red in production.

---

## 9. The studio: disciplines, agents and the line

The factory serves a game studio building an RTS, not a generic software shop. A studio is organised by
**discipline** (engineering, art, design, audio, production and QA, publishing). The stations of §3 describe **how
work moves**; disciplines describe **who does it and what "done" means**. The two are axes of one grid. Each
discipline gets:

- **an agent** (`.claude/agents/<role>.md`) with the domain rules for its area, loaded only when used;
- **its domain skills** (the five in `.claude/skills/`, plus the new ones below);
- **a discipline gate**: the commands and the review that define "done" for that discipline's output;
- **a station**: the cloud (CPU only) or the Mac (Blender, Metal, Meshy), because that hardware split is real;
- **a reviewer**: another discipline's agent, or the lead where taste is the judge.

### 9.1 The studio chart

```mermaid
flowchart TB
    classDef lead fill:#fde68a,stroke:#b45309,color:#1f2937
    classDef have fill:#dbeafe,stroke:#1d4ed8,color:#1f2937
    classDef fix fill:#e0e7ff,stroke:#4338ca,color:#1f2937,stroke-dasharray: 4 3
    classDef new fill:#f3f4f6,stroke:#6b7280,color:#1f2937,stroke-dasharray: 2 2
    classDef later fill:#ffffff,stroke:#d1d5db,color:#9ca3af,stroke-dasharray: 2 2

    LEAD(["The lead<br/>creative director + publisher<br/>rulings, taste, merges to main"])
    PROD["producer (the PM session)<br/>schedule, scope, rulings broker"]
    OPS["devops-engineer, factory-auditor,<br/>fleet-supervisor (§7, the factory itself)"]

    LEAD --> PROD
    PROD --> OPS

    subgraph ENG["Engineering"]
        E1["gameplay-engineer (new)"]
        E2["sim-guard (have)<br/>invariants reviewer"]
        E3["graphics-engineer<br/>(render-vfx, refreshed)"]
        E4["perf-analyst (have)"]
        E5["tools-engineer (new)"]
        E6["backend-engineer (new)"]
        E7["network-engineer (new)"]
    end
    subgraph ART["Art and animation"]
        A1["concept-artist (new)"]
        A2["environment-artist (new)"]
        A3["character-artist<br/>(blender-art, refreshed)"]
        A4["tech-artist (new)<br/>realism + wow"]
        A5["animator (new)"]
        A6["vfx-artist<br/>(split from render-vfx)"]
        A7["ux-designer (new)"]
    end
    subgraph DES["Game design"]
        D1["systems-designer (new)"]
        D2["balance-analyst (have)"]
        D3["campaign-designer, level-scripter,<br/>mission-author (have)"]
        D4["narrative-designer,<br/>campaign-historian (have)"]
    end
    subgraph AUD["Audio"]
        U1["audio-designer (new)<br/>SFX, music briefs, voices, mix"]
    end
    subgraph QA["QA and release"]
        Q1["qa-engineer (new)"]
        Q2["playtest (have)"]
        Q3["content-validator<br/>(have, refreshed)"]
        Q4["release-manager (new)<br/>notes, version alignment"]
    end
    subgraph PUB["Later: wave 3"]
        P1["community-manager (new)<br/>drafts only, never posts"]
        P2["liveops-analyst (new)<br/>reads exports, never production"]
    end

    PROD --> ENG & ART & DES & AUD & QA & PUB

    class LEAD lead
    class E2,E4,D2,D3,D4,Q2 have
    class E3,A3,A6,Q3 fix
    class E1,E5,E6,E7,A1,A2,A4,A5,A7,D1,U1,Q1,Q4 new
    class P1,P2 later
```

Solid blue is an agent that exists and is current. Dashed indigo exists but needs a refresh or a split. Dotted grey
is new. Faded is deferred to a later phase.

### 9.2 Each discipline: today, the gap, the proposal

The "today" column is measured from the repo on 24 Nov 2026.

| Discipline | Today | Gap (evidence) | Proposal | Gate ("done") | Station |
|---|---|---|---|---|---|
| **Gameplay programming** | `general-purpose` builds; `sim-guard` reviews | no builder carries the sim rules, so each brief re-pastes them | `gameplay-engineer`: builds in `packages/sim` and gameplay `packages/app`, loads `docs/agent-notes/sim-and-orders.md` | `test`, `test:determinism`, `balance` if tuning moves; `sim-guard` reviews | cloud |
| **Engine and graphics** | `render-vfx`, `perf-analyst`; skill `rts-art-direction` | **`render-vfx` is stale**: it still calls PixiJS "the default and THE REFERENCE" and cites `validate:assets`, which no longer exists in `package.json` (both retired at A3.3) | refresh it as `graphics-engineer` (renderer code only) | golden-baseline in CI, `perf:memory`, `perf:load`, the draw-call budgets | cloud; Metal checks on the Mac |
| **Tools programming** | nobody; `tools/` has 212 entries | validators, harnesses and pipelines are built ad hoc, and the "harness scripts must EXIT" and falsification rules are re-learned | `tools-engineer`: owns `tools/src/**`, validators, harnesses and the asset pipelines' code. CI workflows stay with `devops-engineer` | each new check ships with its falsification; the harness exits | cloud |
| **Backend and network** | nobody | GH-559, the security review, has 297 comments; the accounts and credits stack GH-1680 ran C0 to C10; the D1 50-query cap was found late (P4) | `backend-engineer` (Sonnet implements, Opus reviews every security task: the lead's ruling of 8 Nov): `packages/worker`, `packages/economy`, D1 migrations, `deploy-steps.json`, the budget pre-flight. `network-engineer`: `packages/net`, lockstep, the relay, versus rooms, desync logs | Worker tests under Miniflare, query budgets, `versus` pins, the three-engine hash; Opus security review | cloud, never production |
| **Concept art** | nobody; the rule is "numbers table before any render" | briefs and Meshy prompts are written on the Mac by `blender-art`, which keeps the Mac busy | `concept-artist`: writes the art brief, the numbers table, references and Meshy prompts, using `rts-art-direction` and `levant-terrain`. **The lead approves the numbers** before anything renders | the brief exists and cites the 22-step matching checklist; the lead's typed go | cloud |
| **Environment art** | skill `levant-terrain`; `blender-art`; backdrop tools | maps' *look* (ground, scatter, backdrop, palette) has no owner apart from the level designer | `environment-artist`: terrain palette, scatter, backdrop layouts, props | `backdrop:test`, `backdrop_lozenge.test.ts`, the terrain gates | cloud for layout; Mac for Blender |
| **Character and hard-surface art** | `blender-art` | **stale**: 15 references to sprites, PixiJS or `validate:assets` | refresh as `character-artist`: units, vehicles, buildings through the vehicle and infantry pipelines | `validate:meshes`, `mesh_roster.test.ts`, provenance in `ASSET_PROVENANCE.md` / `ATTRIBUTION.md` | Mac |
| **Technical art** | split between `render-vfx` and `blender-art`; the realism references exist but nobody owns their use end to end: the five domain skills (sourced munitions calibration, PBR albedo tables, terrain, vehicle and infantry motion), the look uplift (GH-943), presentation physics (Rapier ragdolls, debris and wreck tumble, GH-1223), `blast:capture`; readability checks sit piecemeal (`cvd.test.ts`, `delta-e2000.ts`, silhouette IoU, `map_visibility.ts`) | nobody owns **the wow**: whether the battlefield looks and moves like the real thing, and stays readable and inside the frame budget while doing it | `tech-artist`, whose **goal is visuals and effects as realistic as possible, for a wow effect, with readability and the frame budget as guard rails** (§9.7). Owns the realism references, the hero moments, pipeline order, budgets, rigs, the art half of shaders, and the realism and readability scorecards. **Reviews every R6 change and every R2 change that moves a frame** | realism checks pass, the lead's wow review on the hero moment, readability does not regress, and the preset's cost budget holds | cloud review; Mac for Blender and Metal look-dev |
| **Animation** | skills `infantry-movement`, `vehicle-movement`; `rig.py` and the motion and gait passes | clips are authored in code, but no agent owns gait, posture and clips | `animator`: clips, gait passes, vehicle motion; never hand-posed | `mesh_gait.test.ts`, `gait-captures` | Mac |
| **VFX** | `render-vfx`; skill `explosion-physics`; `data/vfx/` | VFX data and renderer code share one agent | split out `vfx-artist`: emitters, munitions, `hdr-gains.ts`, blast specs | `validate:data` (emitter schema), `blast:capture`, palette keys only | cloud; captures on the Mac |
| **UI/UX** | `render-vfx` (colour only); `docs/design/hud-spec.html`; `ui:shots` | no information-hierarchy or first-time-player owner (GH-1408, GH-1413) | `ux-designer`: HUD and menu hierarchy, mocks, i18n and pseudo-locale, accessibility (CVD, text size, reduced motion) | `validate:ui`, `ui:shots` report, `?pseudo=1` capture, `ui:routes` in CI | cloud |
| **Systems design** | `balance-analyst` measures; tuning is parked by ruling | economy, coins, credits, upgrade branches and production numbers have designs but no designer agent (GH-1384, GH-1387) | `systems-designer`: economy and progression design docs and numbers tables. `balance-analyst` stays the measurer | `balance` within the cost-curve band, `playtest` ladders, `store:threats` | cloud |
| **Level design** | `campaign-designer` → `level-scripter` → `mission-author` → `playtest` | versus maps have probes (`versus:probe`, `spacing:census`) but no designer in the chain | extend `level-scripter` to versus maps, or add `versus-map-designer` later | `validate:data`, `playtest`, `versus:probe` | cloud |
| **Narrative** | `narrative-designer`, `campaign-historian` | covered | none | the naming rule, ≤ 48-character labels, `player-wording.test.ts` | cloud |
| **Audio** (sound design, music, implementation) | nobody; there are `validate:audio` (11 test scripts), `audio:mix`, `docs/polish/audio-plan.md` and `docs/audio/main-theme-prompt.md` | a whole discipline with gates and no owner; licence rules apply to audio exactly as to art | `audio-designer`: SFX sourcing with provenance, music briefs, voice lines with `narrative-designer`, the mix and the implementation in the app's audio code | `validate:audio`, the licence and redistribution check, the music-off test rule | cloud (no GPU needed) |
| **Production** | the PM session; its role skill `roaring-lions-pm` lives on the Mac only | a cloud session cannot load the producer's playbook | commit a `producer` skill and agent to the repo (without the PM's private memory) | the board, the rulings card, the WIP and pace numbers (§8) | Mac + cloud |
| **Release management** | the release step in `ci.yml`'s `version` job; `next.json` drafted at promotion by whoever is asked; the steward's back-merge | no owner for the notes or for the version across every surface (§9.6) | `release-manager` (§9.6) | `pnpm release:align` green; the coverage metric at 100% | cloud |
| **QA** | `playtest`, `content-validator` (stale: 4 references to `validate:assets`), "RL cloud regression" | functional bug hunts and repro are ad hoc; compliance has tickets (GH-1417 legal pack, GH-1418 Steam demo) but no checklist owner | `qa-engineer`: repro → failing test → ticket, regression triage, a **release compliance checklist** (Steam build, age rating, privacy, legal); refresh `content-validator` | every bug ticket carries a repro and a failing test; the checklist is green before a promotion that ships a build | cloud |
| **Marketing and community** *(deferred: wave 3)* | the `community-feedback-check` scheduled task (read-only); devlogs; GH-1419 trailer | drafting is ad hoc | `community-manager`: drafts devlogs, Steam page copy and patch notes from `data/release-notes/next.json`; summarises feedback into S1 issues. **It never posts**: the lead does | the release-notes filter gate (GH-1622); naming rule | cloud |
| **LiveOps and analytics** *(deferred: wave 3)* | `/stats`, feedback triage, public `/arena-results`; GH-1410 adds client errors | nobody turns the numbers into tickets | `liveops-analyst`: reads the exports the lead provides and the public pages, finds funnel drop-offs, crashes and balance outliers, and files S1 issues with the numbers attached. **It never touches production, D1 or `/stats` itself** | each ticket cites its data and its filter | cloud |

### 9.3 Feature crews: how disciplines move along the line

A feature is staffed as a **crew**: one lead discipline, with others joining in order. The crew template lives in the
issue form (S1 gets a "lead discipline" field and a "crew" field), and the scheduler (§6) runs a crew's independent
steps in parallel. Two examples:

```mermaid
flowchart LR
    classDef lead fill:#fde68a,stroke:#b45309,color:#1f2937
    classDef mac fill:#fce7f3,stroke:#be185d,color:#1f2937
    classDef cloud fill:#dbeafe,stroke:#1d4ed8,color:#1f2937

    subgraph UNIT["Crew: a new unit"]
        U1["systems-designer<br/>role, price, numbers"] --> U2["concept-artist<br/>brief + numbers table"]
        U2 --> UL(["lead approves numbers<br/>(and Meshy credits)"])
        UL --> U3["character-artist<br/>model, kit, wreck"]
        U3 --> U4["animator<br/>clips, gait"]
        U4 --> U5["tech-artist<br/>validate:meshes, budgets"]
        UL --> U6["gameplay-engineer<br/>unit JSON, schema"]
        U6 --> U7["balance-analyst<br/>cost-curve band"]
        UL --> U8["audio-designer<br/>weapon, engine, voice"]
        UL --> U9["narrative-designer<br/>blurb"]
        U5 & U7 & U8 & U9 --> U10["ux-designer<br/>card, icon, portrait"]
        U10 --> U11["qa-engineer<br/>roster tests, playtest"]
    end

    subgraph MIS["Crew: a new mission"]
        M1["campaign-designer"] --> M2["narrative-designer"] --> M3["level-scripter"]
        M3 --> M4["environment-artist<br/>map look, backdrop"]
        M3 --> M5["mission-author<br/>JSON"]
        M4 & M5 --> M6["playtest<br/>ladder"] --> M7["qa-engineer"]
    end

    class UL lead
    class U3,U4 mac
    class U1,U2,U5,U6,U7,U8,U9,U10,U11,M1,M2,M3,M4,M5,M6,M7 cloud
```

Pink runs on the Mac and blue in the cloud. After the lead approves the numbers, the art, the data, the audio and
the text proceed in parallel. Only the Blender steps queue on the Mac.

### 9.4 Studio phases and what tightens in each

| Phase | The repo's milestone | What tightens |
|---|---|---|
| Pre-production | specs and spikes | design-heavy; Opus-heavy; spikes ship behind sandbox flags only |
| Production | M1–M3 | the full line; crews; the merge train |
| Alpha (feature complete) | before G4/G7 | **feature lock**: new features need a lead ruling; QA owns the priority order |
| Beta / content lock | Steam demo (GH-1418) | **string freeze** for the locales (`locales-pending.yml`); art lock; only fixes ride the train |
| Launch | M5 | the compliance checklist; promotion only with QA's green |
| LiveOps | after launch | wave 3 starts here: `liveops-analyst` and `community-manager` feed S1; seasonal content runs through the same crews |

### 9.5 Keeping it affordable

Twenty-odd agents sounds expensive, but an agent costs nothing until it is called, and a focused definition is
cheaper than re-pasting the rules into every brief. The `factory-auditor` (§7.2) checks this claim with receipts. Two
rules:

1. **Refresh before adding.** Three existing agents are stale (`render-vfx`, `blender-art` and `content-validator`
   describe the retired sprite and PixiJS pipeline and a `validate:assets` command that no longer exists). A stale
   agent is worse than none, because it gives confident wrong instructions. A check in `tools/src/` should refuse an
   agent file that names a `pnpm` script missing from `package.json`, with its falsification: point one agent at
   `pnpm validate:assets` and watch the check go red.
2. **Add by evidence, in three waves.**
   - **Wave 1**, gaps with tickets and pain behind them: `backend-engineer` (GH-559, GH-1680), `audio-designer` (a
     whole discipline unowned), `tech-artist` (budgets found late), `ux-designer` (GH-1408, GH-1413), `qa-engineer`
     (GH-1417, GH-1418), `release-manager` (§9.6), `producer` (the PM skill committed).
   - **Wave 2**, once wave 1's receipts show the pattern pays: `gameplay-engineer`, `tools-engineer`,
     `network-engineer`, `concept-artist`, `environment-artist`, `animator`, the `vfx-artist` split,
     `systems-designer`.
   - **Wave 3, after launch** (the lead, 24 Nov: publishing and LiveOps wait for a later phase): `community-manager`
     and `liveops-analyst`. Until then the lead writes public posts, and feedback triage stays as it is.

The three overseers of §7 (`devops-engineer`, `factory-auditor`, `fleet-supervisor`) are not in these waves: they run
the factory, so they come with it (F8).

### 9.6 `release-manager`: release notes and one version everywhere

**Why:** a release touches many surfaces, and today each is aligned by a separate mechanism with no one checking the
whole.
- The `version` job writes the root `package.json`, an annotated `v<X>` tag and a `cut/v<X>` tag, renames
  `next.json`, and publishes the GitHub release.
- Everything else derives from `package.json`: the menu and HUD version (`GAME_VERSION`, major.minor, in
  `packages/app/vite.config.ts`), the service-worker cache name (`APP_BUILD`), and the desktop manifest
  (`tools/desktop/build-local.mjs`).
- The deploy is the lead's, by hand, until Cloudflare builds return on 1 Dec.

The repo has already lost alignment three ways:
- a red `visual` run skips `version`, so `main`'s tip stays unreleased (HANDOVER §6);
- `--follow-tags` silently dropped a lightweight tag on the first live run (the `ci.yml` comment);
- `gh release create` failing after the tag push leaves a tag with no release (`release-notes.md`).

**What it owns:**
1. **Release notes** (S9): the fragment fold preview in the promotion PR, a wording draft for each fragment that needs
   one, the coverage count (every player-facing PR in the range has a line), and the "HOLD FOR LEAD: copy" PR. The
   lead approves the wording, as today.
2. **The version alignment check**, `pnpm release:align` (new, `tools/ci/release-align.mjs`, a script, so no tokens).
   It runs after every release and before every promotion, and prints one line per surface:

   | Surface | Written by | Aligned when |
   |---|---|---|
   | root `package.json` `"version"` | the `version` job | it is the source |
   | annotated tag `v<X>` and `cut/v<X>` | the `version` job | both exist, are annotated, and point at the bump commit |
   | GitHub release `v<X>` | `release-notes-md.mjs` | it exists and its body equals the render of `v<X>.json` |
   | `data/release-notes/v<X>.json` | the `version` job | it exists, its `"version"` is X, and `next.json` (or `next.d/`) is empty on `main` |
   | menu/HUD version, service-worker cache, desktop manifest | derived from `package.json` at build | the derivation still reads the root `package.json` (a pin test) |
   | `dev` after the release | the steward's back-merge | `dev`'s `package.json` version equals `main`'s |
   | `main`'s tip | — | the tip is the bump commit, so no landed commit is unreleased |
   | the deployed build | **the lead**, by hand | the release manager prints the expected version and commit; the lead confirms after the deploy. Agents never touch production |

   Its falsification ships with it: delete a `cut/v<X>` tag in a scratch clone, and separately edit `v<X>.json`'s
   version, and show each run go red.
3. **Promotion readiness:** a checklist at the top of the promotion PR. `main` is green (GH-1409). The deploy steps
   are listed. The notes preview is there. The last back-merge happened. Any save-format change in the range
   (`SAVE_VERSION` in `packages/economy/src/slot.ts`, the mission-save format) has a player-facing line. That is
   exactly the kind of entry this release already carries: "A mission you saved or paused in an earlier version now
   starts over".
4. **Hotfixes:** a hotfix branch (as `hotfix/v0.134.2-freeplay-works`, PR 1667) gets its own `v<X>.json` and its own
   alignment run, and its back-merge to `dev` is tracked like any other.

**What it never does:** merge the promotion, deploy, run `wrangler`, push a tag by hand (the `version` job does), or
edit a released `v<X.Y.Z>.json`. Steam and desktop build versions join the check when the demo build (GH-1418) ships.

**Model:** Sonnet for the wording; the alignment check is a script. **Station:** cloud.

### 9.7 Technical art: realism and the wow, inside readability and the frame budget

**The goal (the lead, 24 Nov 2026):** visuals and effects as realistic as possible, so that the player says "wow". A
155 mm round should land like a 155 mm round. A Merkava should pitch and settle like 65 tonnes. Dust should hang over
a wadi the way it does in the Negev. A building should come down the way concrete does.

**Two guard rails, not goals.** At RTS zoom a beautiful frame the player cannot read loses the game, and a frame
that runs slow loses the player. The R1 measurement already reads 21.8 to 23.2 ms submit p95 at 300 units, against
16.7 ms (`docs/PERFORMANCE.md`). So realism is pursued **inside** two limits:
- **readability does not regress** (the scorecard below);
- **the quality preset's cost budget holds.** The wow scales with the preset: `high` may spend what its budget allows
  on the hero moments, while `low` must stay readable and cheap. The quality presets (`packages/render/src/quality.ts`)
  already exist for exactly this. Presentation physics, for one, is never loaded on `low`.

#### How the tech artist knows the work is realistic: grounded in sources, not taste alone

| Realism | The reference it is held to | Check |
|---|---|---|
| **Blasts and destruction** | `explosion-physics`: cube-root scaling, the munitions calibration table (grenade 0.24 to Mk 84 450 kg TNT), fireball, crater, dust and ejecta timings, building response; the 2026-11-09 explosion-scale spec | each emitter's size and timing within the skill's table for its munition class (`data/vfx/munitions.json`); a mapping test, in the spirit of `munitions.test.ts` |
| **Materials** | `rts-art-direction`: PBR albedo in linear and sRGB, roughness and metal per class, the 22-step matching checklist | the albedo, roughness and metal of each textured asset within the class band; `validate:meshes` gains the band as a report first |
| **Terrain, light and air** | `levant-terrain`: region profiles, palette ramps, haze, dust days, sun by time of day | the palette ramp against the region profile; time of day against the skill's sun table |
| **Vehicle motion** | `vehicle-movement`: acceleration, turning, pitch and settle, turret slew, calibrated to tiles and ticks | the presentation motion within the skill's calibration table (frame clock, presentation only; the sim is untouched) |
| **Infantry motion** | `infantry-movement`: gait, postures, the rush, spacing | `mesh_gait.test.ts`, `gait-captures` |
| **Physics** | presentation physics (Rapier, `packages/render/src/three/physics/**`): ragdolls, debris, wreck tumble | the `ragdoll` scenario; plausibility bounds on debris velocity and tumble. **It never feeds the sim** (invariant 4) |

The rule is that **every realism claim cites its reference**. A brief says "120 mm mortar, ~4.0 kg TNT, fireball
radius X per the table", not "bigger explosion".

#### How it knows there is a wow: hero moments and the lead's eye

Realism checks prove the numbers are right. Only a person can say "wow", and that person is the lead.
- **A hero-moment list**, kept by the tech artist and ranked by how often a player sees each moment and how far it
  falls short of the reference. Candidates: the 155 mm impact and its dust column, a building collapse, a tank
  brewing up, tracer and muzzle light at dusk, rain on the green maps, smoke drifting across a street, a ragdoll
  thrown by a blast.
- **Each hero moment has a capture**: a fixed scene and tick, recorded at play zoom and close up, captured on the Mac
  (Metal, one browser, music off) with `blast:capture` or a look-dev scene. It sits beside a real-world reference
  image or clip from the skill's references. The capture conditions (backend, resolution, tick) are stated with every
  image, as the repo already requires.
- **The wow review.** The lead sees before, after and reference side by side, cropped at 1:1, and answers "wow", "not
  yet" or "no". That answer is the downstream truth signal for this station (§8.4). A "not yet" with a reason becomes
  the next iteration's brief.

#### The guard rails, measured

**The readability scorecard** (`pnpm readability`, report-only until its noise floors are measured: ruling Q15) runs
on fixed scenes at play zoom on SwiftShader in CI. It reuses existing checks:

| Read | Measure | Existing piece |
|---|---|---|
| Unit against ground | the luminance and ΔE2000 contrast of each unit's silhouette against the ground, per theme | `delta-e2000.ts`, the wetland and height-blend readability tests |
| Team at a glance | ΔE between team colours in all four variants, CVD-simulated | `cvd.ts`, `support-rings-cvd.test.ts`, `wounded_ring_cvd.test.ts` |
| Type by silhouette | the IoU of each unit's silhouette against every other unit's | `validate:meshes` (`IOU_LIMIT`) |
| State | wounded, suppressed, in-cover and selected stay separable | the ring and icon tests |
| Text and HUD | the contrast of every HUD text pair | `bad-text-contrast.test.ts`, `prefers-contrast.test.ts` |
| What can be seen | fog, haze and shroud visibility; and **effects must not hide the fight**: smoke, dust and blast light leave units findable after the effect's peak | `map_visibility.ts`; a new effect-occlusion read |

**The cost row**, per quality preset, on the same scenes: draw calls (`perf:census`, a CI gate at 12.348 ±5% a
living unit), triangles, texture MiB per class (the `validate:meshes` ratchet), the JS heap (`perf:memory`), and frame
time on the Mac for the hero-moment scenes.

**The decision rule:**
- More realism, with readability and cost both held, ships after the wow review.
- More realism with a readability loss does not ship until the effect is reshaped (shorter, more transparent at its
  peak, or held in the background).
- More realism at a cost above the preset's budget is a trade: it goes to the lead with the wow capture and both
  numbers on one card, and it is usually solved by gating it to `high`.

**The falsifications** ship with the checks: scale one emitter to half its munition's table value and show the
blast-realism check go red; desaturate a team colour and show the team column drop; double one unit's triangles and
show the cost row rise.

**The tech artist's skills:** all five domain skills (`rts-art-direction` first, then `explosion-physics`,
`levant-terrain`, `vehicle-movement`, `infantry-movement`). It works with the `vfx-artist`, the `graphics-engineer`
and the `character-artist` in a crew (§9.3), and on the Mac for Blender and Metal look-dev.

### 9.8 The domain skills on the line

The five project skills in `.claude/skills/` carry the sourced real-world numbers the art, terrain, effects and
movement work is judged against. Agents alone do not make them used, so they are wired into every station that
touches that work:

| Skill | Use it for | Where the line asks for it |
|---|---|---|
| `rts-art-direction` | any art, material, lighting or look question; matching a Blender or Meshy asset; Meshy prompts, de-lighting, export | `art/**`, unit rendering, the environment, the palette |
| `levant-terrain` | how the ground and real Levant places look; soil, rock, vegetation, buildings, props, backdrops and their Meshy prompts | the terrain renderer, `data/maps/**`, backdrop tools, the palette |
| `explosion-physics` | explosions, impacts and destruction; blast, crater, scorch, dust, debris, blast light, collapse, wrecks, damage | `data/vfx/**`, the VFX and blast code, presentation physics |
| `infantry-movement` | how soldiers move and fight; gait, clips, postures, suppression, the rush, squad spacing; figures, rigs, clips | `tools/units/**`, infantry kit, formations, unit data |
| `vehicle-movement` | how vehicles move; turning, pivoting, reversing, acceleration, running gear, pitch, settle, turret slew | track motion, formations, unit data |

- **S1 intake:** the issue form asks which skills apply.
- **S2 design:** a spec for that work cites the skill's numbers in its §B.
- **S4 build:** the agent opens the skill before it writes numbers, a Meshy prompt or a clip (`blender-art`'s
  job-to-skill table; `tech-artist`, `render-vfx`).
- **S5 verify:** `pnpm factory:verify --plan` lists "domain skills to open first" from the `skills` rows of
  `tools/factory/gate-matrix.json`. This is advisory: whether a skill was used cannot be checked mechanically, so it
  names them, it does not gate.
- **S6 review:** the PR template's "Domain skills consulted" section is where the reviewer and the `tech-artist`
  check each number against its skill.
- **The guards:** `tools/src/factory/agent-files.test.ts` (a named skill exists, the agent has the Skill tool, every
  skill is reached) and `tools/src/factory/verify.test.ts` (every skills row matches real files, every skill has a row).

---

## 10. Roll-out: each phase is one PR into `dev`, and each is useful alone

| Phase | Delivers | Fixes | Size |
|---|---|---|---|
| F0 | `factory:*` labels, `risk:*` labels, the issue form, a PR template (receipt, risk class, `Closes GH-NNN`, falsification, release-notes fragment or `Release-notes: none`), the Actions summary and artifact reports (no public board issue) | P9, P10 | 0.5 day, no code |
| F1 | `tools/factory/gate-matrix.json` + `pnpm factory:verify` + its tests and falsification | P6, the casebook rule | 1–1.5 days |
| F2 | the event-driven steward: subscribe on open, merge on green+approve, the heartbeat task, the idle page | P3, P8 | 1 day (session config and a brief, almost no repo code) |
| F3 | the merge train: `tools/factory/train.ts` (compose, push, bisect), the exclusion rules, tests | P1 | 2 days |
| F4 | the bless station: 3-run identity in `visual-baseline-bless.yml`, region attribution in the diff report, cropped panels in the PR body | P2 | 1.5–2 days (CI-only work; blessed from CI numbers) |
| F5 | spec §B/§G headings in the writing-plans template, the spec checker, the budget meters runnable as one `pnpm budgets` | P4 | 1 day |
| F6 | the pacing governor (`tools/factory/pace.ts`) | P7 | 0.5 day |
| F7 | **parallel build**: touch sets in the plan template, the scheduler (`tools/factory/schedule.ts`: conflict graph, `lock:*` labels, WIP cap), ephemeral builder sessions, release-notes fragments (a schema change) | P6, wall clock | 2–3 days |
| F8 | **the three overseers** (with the `devops-engineer`'s CI watchdog, `tools/factory/ci-watch.ts`): `.claude/agents/devops-engineer.md`, `.claude/agents/factory-auditor.md` and `fleet-supervisor` (`tools/factory/fleet.ts` plus its cloud scheduled task, replacing the PM's keepalive and idle-worker loops), the first CI health and token reports, and the ownership table of §7.4 | P1, P2, P7 | 1 day, then one report each a week |
| F9 | **observability**: the receipt schema, the collector, the dashboard artifact, the SLO alerts, the Actions summary and artifact reports (no public board issue) | §8 | 1.5–2 days |
| F10 | **studio wave 0**: refresh `render-vfx`, `blender-art` and `content-validator`; the agent-file check (a named `pnpm` script must exist) with its falsification | stale agents | 0.5–1 day |
| F11 | **studio wave 1**: `backend-engineer`, `audio-designer`, `tech-artist`, `ux-designer`, `qa-engineer`, the `producer` skill; the issue form's "lead discipline" and "crew" fields; the unit and mission crew templates | §9 gaps | 2 days |
| F12 | **studio wave 2**: the eight roles of §9.5's wave 2, each only if wave 1's receipts show agents pay | §9 gaps | 2 days |
| F13 | **release management**: `.claude/agents/release-manager.md`, `pnpm release:align` with its falsification, the promotion readiness checklist; and **release notes per PR**: the `next.d/` fragment schema, the verify check (with its falsification), the fold in `promotion-pr.yml` and in the release step, the steward's back-merge on the release event, the coverage metric | S9 | 1–1.5 days |
| F14 | **studio wave 3, after launch**: `community-manager` and `liveops-analyst` | deferred by the lead, 24 Nov | 1 day, when launch is dated |
| F15 | **the learning loop**: station contracts in the receipt schema, the escape join in the collector, the per-station playbooks under `docs/agent-notes/factory/`, the weekly retro | §8.4–§8.5 | 1.5 days |
| F16 | **realism and the wow**: the realism checks against the domain skills' tables, the hero-moment list and captures, the wow review; the readability scorecard (`pnpm readability`) and the per-preset cost row as guard rails | §9.7 | 3 days |

The recommended order is **F0 → F2 → F9 (receipts and collector only) → F8 → F1 → F3 → F7 → F4 → F5 → F6**.
- F2 needs almost no code and removes the largest idle time at once.
- Observability comes early on purpose. Without receipts and a baseline week, no later phase can show what it saved,
  and the overseers have nothing to read.
- The overseers come next, because their first reports rank what follows by measured hours and tokens.
- F3 (the train) then cuts the largest CI cost, and F7 (parallel build) cuts the largest wall-clock cost. Both need
  F0's labels and F1's gate matrix.
- F13 (release notes per PR) rides with F1, because its check lives in `factory:verify`. Its fold and release-step
  half waits for the lead's answer to question 8.
- F10 (refreshing the three stale agents) is cheap and safe, and can go at any point. F11 and F12 follow F9, so the
  receipts can show whether the new agents pay.

---

## 11. Questions for the lead (one at a time; each has a default)

1. **The merge train (S7).** May the steward merge a group of approved PRs into `dev` on one combined green run,
   bisecting on red? *Default: yes, for R0 to R3 and R5, with R4 hash-moving and R2 frame-moving PRs riding alone.*
2. **The event-driven steward (S6).** May it merge within minutes of green+approve, without the PM's nudge? *Default:
   yes; `HOLD FOR LEAD` PRs are excluded by label.*
3. **Default-on-deadline rulings (S3).** Which risk classes may take their default when a ruling is overdue? *Default:
   R0 and R1 copy and layout questions only.*
4. **The queue moves to GitHub (S0).** May `cloud-queue.md` be retired in favour of labels? *Default: yes; the PM
   ledger stays local for rulings and preferences.*
5. **The pacing threshold (S0).** How many points ahead of the straight line stop new Opus tasks? *Default: 5.*
6. **The three-run bless (S8).** Is the extra CI time for three captures per scenario accepted (an estimated
   +15–25 min on a bless run only, not on PR runs)? *Default: yes.*
7. **Parallel builders (§6).** How many ephemeral cloud builders may run at once? *Default: 4, lowered automatically
   when pace runs ahead.*
8. **Release-notes fragments (S9, §6.2).** May `data/release-notes/next.json` become one fragment file per PR, folded at
   promotion (a preview for the lead) and at release (into `v<X.Y.Z>.json`), with `factory:verify` refusing a
   player-facing PR that carries neither a fragment nor a `Release-notes: none` line? *Default: yes; the steward
   back-merges `main` into `dev` on each release event.*
9. **The overseers (§7).** May `devops-engineer` and `factory-auditor` be added, report-and-propose only, on a weekly
   schedule, and `fleet-supervisor` every 30 minutes with the right to resume and re-brief workers (never to archive
   a session or change an environment)? *Default: yes; it replaces the PM's keepalive and idle-worker loops.*
10. **The dashboard (§8.2).** Is a private claude.ai artifact acceptable as the factory dashboard, with GitHub as the
    source of truth? *Default: yes; nothing is written to the game's D1 or `/stats`.*
11. **The studio roster (§9).** Are the wave 1 roles right (`backend-engineer`, `audio-designer`, `tech-artist`,
    `ux-designer`, `qa-engineer`, `release-manager`, `producer`), with publishing and LiveOps in wave 3 after launch? *Default: yes, after refreshing the three stale agents first.*
12. **The producer skill (§9.2).** May the PM's `roaring-lions-pm` skill be committed to the repo (minus private memory
    and preferences), so cloud sessions can load it? *Default: yes; the lead reviews the text before it lands.*
13. **Phase locks (§9.4).** Should feature lock and string freeze become labels the train enforces before the Steam
    demo (GH-1418)? *Default: yes, dated by the lead.*
14. **The CI watchdog (§7.1).** May the `devops-engineer`'s watchdog cancel a run that is past its p95 × 1.5 with no
    step progress, and re-run it once? *Default: yes, once per sha; never an empty commit and never a close-and-reopen.*
15. **The readability gate (§9.7).** Should a change that improves readability but costs frame time, draw calls or
    memory always come to the lead as a trade, with the scorecard report-only for its first two weeks? *Default: yes.*
16. **Escapes and playbooks (§8.5).** May station agents write post-mortems on escapes and append playbook lines
    under `docs/agent-notes/factory/`, pruned by the `factory-auditor`? *Default: yes; a mechanical check always beats
    a playbook line.*

---

## 12. What this design does not change

The four invariants. The house rules (no `git add -A`, no `git checkout <file>`, ports, one browser, music off, no
deploys, secrets or production). Every PR targets `dev`, and `main` moves only by the lead's promotion. No agent widens
a threshold, blesses from a branch, closes and reopens a PR, pushes an empty commit, or merges
`data/arena/results.json`. Meshy and art numbers wait for the lead. Nothing here lets the factory approve its own work
for production.
