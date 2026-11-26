# HANDOVER: where the programme state lives

This file used to be the programme ledger (lanes, gates, landed work, risks, handoff prompts). It is retired as a
ledger (GH-1823). Its last version is in git history: `git log -- docs/HANDOVER.md`. Nothing here is updated per
landing; read the places below instead.

| What you want | Where it lives |
|---|---|
| How work moves from an issue to `dev`, and the lead's rulings | `docs/superpowers/specs/2026-11-24-code-factory-design.md`; its **§0 Rulings** win over every later section and over everything below |
| The factory manager's runbook: daily loop, worker brief, risk classes, what is always the lead's | `.claude/skills/factory-manager/SKILL.md` |
| What is queued, building, in review or blocked | GitHub issue labels (`factory:*`, `lane:`, `prio:`, risk, `lock:`), defined in `.github/factory-labels.json` and `tools/factory/labels.mjs`; `node tools/factory/queue.mjs` lists each lane's eligible slices |
| How one station works (intake, design, build, verify, review, train, bless, release) | `docs/agent-notes/factory/` (`README.md` and one playbook per station) |
| Release notes and the promotion | `docs/agent-notes/release-notes.md` (notes in `data/release-notes/next.json` and `next.d/`, the filter gate, the back-merge); `docs/agent-notes/main-green.md` and `data/release/deploy-steps.json` (what `main` needs before and after a promotion) |
| The gates a change must pass | `pnpm factory:verify` (`tools/factory/verify.mjs`), and CLAUDE.md |

GitHub (issues, pull requests and their comments) is the source of truth for the state of any one piece of work.
