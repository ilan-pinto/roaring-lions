## Summary

<!-- What changed and why, in a few lines. Issue references as GH-NNN, never with a hash sign.
The closing line is what moves the issue to in-dev and then done (factory-pr-body checks it): `Closes GH-NNN` for the
slice this PR finishes ("Part of GH-NNN" beside it for a parent), or `Closes: none (<why>)` when it finishes none. -->

Closes GH-

**Risk class:** <!-- R0 docs · R1 app · R2 render · R3 content · R4 sim · R5 server · R6 art · R7 CI/factory -->

## Gates run locally

<!-- The commands you ran and their result. CI-only walks (ui:routes, ui:shots, golden-baseline) are never run locally. -->

- [ ] `pnpm lint` and `pnpm typecheck`
- [ ] the colocated tests of every touched file
- [ ] `pnpm test:determinism` (any change under `packages/sim/`)
- [ ] `pnpm validate:data` / `validate:ui` / `validate:meshes` where the paths call for them

## Domain skills consulted

<!-- For art, terrain, effects, destruction or movement work: the skill(s) opened and the numbers taken from them, e.g.
"Namer 7.45 m per vehicle-movement", "120 mm mortar ~4.0 kg TNT per explosion-physics". `pnpm factory:verify --plan`
lists the skills the changed paths call for; when it names any, name the one(s) you opened, or write "None: <why none
applies>" (factory-pr-body checks it). "None" if the paths call for none. -->

## Falsification

<!-- A new or changed check arrives with an input that makes it fail, constructed and run (CLAUDE.md). Name the
mutation and paste the red line. Delete this section only if the PR adds or changes no check. -->

## Release notes

<!-- One of the two:
  - the entry this PR adds to data/release-notes/next.json (player words; docs/agent-notes/release-notes.md), or
  - Release-notes: none (docs | tests | ci | tooling | flagged-off | never-shipped regression) -->

## Art and AI disclosure

<!-- Any AI-generated art or audio, and its ATTRIBUTION / ASSET_PROVENANCE entry. "None" if none. -->

## Test plan

- [ ] CI
