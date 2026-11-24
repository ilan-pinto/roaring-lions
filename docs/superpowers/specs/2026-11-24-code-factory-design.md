# The code factory: from a ticket to `dev` with no idle hands (design)

Status: **DRAFT for the lead.** Nothing in this document is built. Every proposal is report-only until the lead rules
on it (§8).
Written 24 Nov 2026 from `origin/dev` `d379278`. Sources: the PM session's account of the process (24 Nov, quoted in
§1), `CLAUDE.md`, `docs/HANDOVER.md`, `docs/agent-notes/main-green.md`, `.claude/agents/*`, `.github/workflows/*`, and
the last 30 PRs and 40 open issues on GitHub.

The goal: **a feature moves from a GitHub issue to a merged PR on `dev` through fixed stations**. Each station has one
owner (a session or an agent), one input, one output and one gate. The four invariants, the house rules and the
lead's gates do not change. The factory makes them cheaper to keep, and it removes the hours a green PR spends
waiting for someone to notice it.

---

## 1. The process today (as built, 24 Nov 2026)

### 1.1 Intake → spec → plan

| Step | Today | Where it lives |
|---|---|---|
| Intake | The lead asks the PM session in chat, an audit turns into tickets (the 15 Nov commercial-readiness audit became GH-1378 to GH-1420: 12 dimensions, target 80 each), or an older GH issue | GitHub issues with labels `lane:A-D`, `area:*`, `type:*`, `plan:gate`, `parked` |
| Design | An agent writes `docs/superpowers/specs/<date>-<topic>-design.md` (Opus or the `Plan` agent for judgement, Sonnet for mechanical work). The repo has 163 specs | `docs/superpowers/specs/` |
| Plan | `superpowers:writing-plans` writes `docs/superpowers/plans/<date>-<topic>.md`: goal, architecture, §0 "spec checked against the code", lead rulings, tasks in waves, an estimate. The repo has 119 plans | `docs/superpowers/plans/` |
| Campaign work | The agent chain `campaign-historian` → `campaign-designer` → `narrative-designer` → `level-scripter` → `mission-author` → `playtest`, against `docs/campaign/README.md` | `.claude/agents/` |
| Approval | The lead rules in chat on one question at a time, each with a recommended default, or on a PR titled `HOLD FOR LEAD`. Rulings are written to the issue, the PM ledger and the execution-plan artifact | the issue, the PM's local `_coord/` folder, the execution-plan artifact (`SND5uxua1RtGy82cxR3JC7`) |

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
| P7 | **Token pacing** was eyeballed, and Opus ran 13+ points ahead of the weekly pace | the hold until 25 Nov | S0 governor |
| P8 | **Orchestrator misreads:** open PRs sorted by `updatedAt` treated as merge order; thumbnails judged without cropping | PM self-report | S6/S8 explicit filters, cropped diffs |
| P9 | **State is split** across GitHub, the Mac-local `_coord/` files, an artifact and a stale HANDOVER, so a cloud station cannot read the queue | `cloud-queue.md` is on the Mac only; HANDOVER is 9 days stale | S0 state on GitHub |
| P10 | **No intake template.** `.github/` has no issue forms and no PR template, so every ticket's shape is improvised | `ls .github` | S1 intake |

---

## 3. The factory: stations and the conveyor

```
 ┌──────────┐  ┌─────────┐  ┌────────┐  ┌──────────┐  ┌────────┐  ┌────────┐  ┌──────────┐  ┌───────┐  ┌───────────┐
 │S1 intake │→ │S2 design│→ │S3 rule │→ │S4 build  │→ │S5 local│→ │S6 review│→│S7 train  │→ │S8 bless│→│S9 promote │
 │ issue    │  │ spec +  │  │ lead,  │  │ worktree │  │ verify │  │ fresh   │  │ combined │  │ 3-run │  │ weekly,   │
 │ form     │  │ budgets │  │ batched│  │ per slice│  │ by path│  │ reviewer│  │ CI, merge│  │ ident.│  │ lead only │
 └──────────┘  └─────────┘  └────────┘  └──────────┘  └────────┘  └────────┘  └──────────┘  └───────┘  └───────────┘
        ▲                                                                                                   
        └──────────────── S0 control: state on GitHub, WIP limits, pacing governor, metrics ─────────────────┘
```

Each station has one input, one output, a gate and an owner. A work item is **one GitHub issue**, and its position on
the line is **one label** from the `factory:` set (§4). No station reads anything but GitHub and the repo. That rule
is what lets a cloud worker pick up a slice without the Mac being awake.

### S0 Control (cross-cutting): owned by the PM

- **State on GitHub.** `cloud-queue.md` becomes a query: `is:open label:factory:ready-to-build lane:X`, ordered by
  a `prio:` label and then by issue number, never by `updatedAt` (P8). The PM's ledger stays local for rulings and
  preferences. Everything that drives work moves to labels and issue comments (P9).
- **WIP limits** per lane and per station: at most 1 slice in build per cloud worker, 3 Mac subagents, 1 Metal or
  Blender job, 1 bless in flight (that last one is already a protocol in HANDOVER §7).
- **The pacing governor** (P7): one script, `tools/factory/pace.ts`. It reads the reset time (Wednesday 11:00Z) and
  the usage so far, and prints `ahead`, `on pace` or `behind` against a straight line to the reset. The cloud keepalive
  refuses to brief a new Opus task while the reading is `ahead` by more than N points (N is the lead's number,
  default 5). This is arithmetic, not judgement, so it can run on a schedule.
- **Metrics** (§6) are written once a day to an issue comment on a pinned "factory board" issue, and the plan artifact
  reads from there.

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

### S2 Design: owned by `Plan` (Opus), or the campaign chain for R3

- **Output:** a spec plus a plan in today's shape (`docs/superpowers/{specs,plans}/`), with two new mandatory headings:
  - **§B Budgets pre-flight** (P4). It lists every hard budget the slice spends against, with today's reading and the
    slice's estimate: D1 queries per invocation (50), `MAX_STRUCTURES` (256), the mission JS heap (160 MiB, GH-1739),
    the 50 ms tick at 300 units, draw calls (+7 for the swarm and beam), texture memory per class, the CI job timeouts
    (130/140 min). A budget meter that exists (`perf:memory`, `perf:load`, the cron budgets in `gates`) is RUN here and
    its output pasted, not cited.
  - **§G Gate map.** For each task, the gates it must pass, generated from the paths it will touch (S5's table), so
    the build agent knows before it starts that it will need `test:determinism` or a bless.
- **Gate:** a Sonnet "spec checker" confirms that §0 (the spec checked against the code), §B and §G exist and cite
  real files. It is mechanical, so it is cheap.

### S3 Ruling: owned by the lead, brokered by the PM

- **Batching** (P5): the PM collects open questions into **one ruling card a day** on the factory board issue: each
  question with its recommended default and a deadline. A question with no answer by its deadline takes its default
  **only** where the lead has said in advance that the class may (for example R0 and R1 copy questions). R4, R5 and R6
  questions never default.
- **Hold placement:** "must happen before deploy" goes on the promotion checklist, and does not block the merge into
  `dev` (already the practice since 23 Nov; this makes it the rule).
- **Output:** `factory:ruled` → the PM cuts the plan into slices, one issue each, labelled `factory:ready-to-build`.

### S4 Build: owned by the lane's cloud worker, or the Mac station for R6

- **One worktree, one branch, one slice** (P6): `git worktree add ../wt-<issue> -b claude/gh<issue>-<slug> origin/dev`.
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
  min, the long fallback) lists `is:open is:pr base:dev label:factory:approved` with explicit filters and merges any
  PR that the events missed. The PM's idle-worker check reads the heartbeat's last comment and pages the lead if it is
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

### S9 Promotion: unchanged

The weekly `promotion-pr` workflow, the deploy-steps checklist, the main-green rule, and the lead's merge and deploy.
The factory only adds one line to the body: the week's §6 metrics.

---

## 4. The state machine (labels)

```
factory:intake → factory:triaged → factory:designing → factory:awaiting-ruling → factory:ruled
  → factory:ready-to-build → factory:building → factory:verifying → factory:in-review
  → factory:approved → factory:on-train → (merged; label removed) 
side states: factory:blocked (names its blocker in a comment), factory:parked (existing `parked`)
```

- Exactly one `factory:` label per issue or PR. A small workflow, `factory-labels.yml`, enforces it and comments when
  a station moves an item, so the issue timeline **is** the audit trail.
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

The lane workers keep their lanes (§1.2). The change is that each pulls its next slice by query instead of waiting
for a brief, and a brief becomes only "start pulling".

---

## 6. Measuring the factory

Written daily by the metrics task to the factory board issue. Each one is computed from the GitHub API, with an
explicit filter written next to it:

| Metric | Definition | Today (to measure) |
|---|---|---|
| Lead time | issue `factory:ruled` → PR merged into `dev` | — |
| Green-to-merge wait | last required check green → merged (P3) | 2–10 h reported |
| CI hours per merged PR | sum of `ci.yml` run minutes ÷ PRs merged (P1) | ~1.5 h+ |
| Review rework rate | PRs with ≥1 fixer round ÷ PRs reviewed | — |
| Lead queue | open items in `factory:awaiting-ruling` (P5) | 13 of 17 at peak |
| Bimodal scenarios | bless refusals for disagreeing runs (P2) | 3 this month |
| Main red share | `tools/src/ci/main-red-share.ts --days=7` (target < 3%) | exists |
| Budget surprises | PRs that raised a hard budget after design (P4) | 3+ this month |
| Pace | governor reading at the daily stamp (P7) | — |

Each metric's first commit shows it reading a known value: run it against last week's PRs and compare it with a hand
count of three of them.

---

## 7. Roll-out: each phase is one PR into `dev`, and each is useful alone

| Phase | Delivers | Fixes | Size |
|---|---|---|---|
| F0 | `factory:*` labels, `risk:*` labels, the issue form, a PR template (receipt, risk class, `Closes GH-NNN`, falsification), the factory board issue | P9, P10 | 0.5 day, no code |
| F1 | `tools/factory/gate-matrix.json` + `pnpm factory:verify` + its tests and falsification | P6, the casebook rule | 1–1.5 days |
| F2 | the event-driven steward: subscribe on open, merge on green+approve, the heartbeat task, the idle page | P3, P8 | 1 day (session config and a brief, almost no repo code) |
| F3 | the merge train: `tools/factory/train.ts` (compose, push, bisect), the exclusion rules, tests | P1 | 2 days |
| F4 | the bless station: 3-run identity in `visual-baseline-bless.yml`, region attribution in the diff report, cropped panels in the PR body | P2 | 1.5–2 days (CI-only work; blessed from CI numbers) |
| F5 | spec §B/§G headings in the writing-plans template, the spec checker, the budget meters runnable as one `pnpm budgets` | P4 | 1 day |
| F6 | the pacing governor and the metrics task | P7, §6 | 1 day |

The recommended order is **F0 → F2 → F1 → F3 → F4 → F5 → F6**. F2 needs almost no code and removes the largest
idle time at once. F3 removes the largest CI cost, but it needs F0's labels to know what may ride together.

---

## 8. Questions for the lead (one at a time; each has a default)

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

---

## 9. What this design does not change

The four invariants. The house rules (no `git add -A`, no `git checkout <file>`, ports, one browser, music off, no
deploys, secrets or production). Every PR targets `dev`, and `main` moves only by the lead's promotion. No agent widens
a threshold, blesses from a branch, closes and reopens a PR, pushes an empty commit, or merges
`data/arena/results.json`. Meshy and art numbers wait for the lead. Nothing here lets the factory approve its own work
for production.
