# fix(GH-3436): an attack click leaves a rearming aircraft the order it is holding

## Summary

A sortie aircraft on its pad being rearmed reads as out of rounds, so a click on an enemy sent it the stay-put halt, and
a halt calls off the order it is holding (GH-3261). No shipped unit flies sorties yet.

**Chosen behaviour: the held order is kept.** The click gives such an aircraft the `attack` order if it can take one,
and otherwise nothing; the held order is flown at take-off. The H key still calls it off.

The same holds for two other ways the click reached it: the attack-move that walks the units whose guns cannot hurt the
target, and the ordinary attack-move at a contact nobody can aim at. It also covers an aircraft gliding in to be rearmed,
because an online room applies the command after touchdown. The sim gains one read-only method, `Sim.isRearming`.

- A click that does give the order (some stores left) replaces the held one, as any new order does.
- Building, casualty and repair clicks are ordinary new orders and still replace it.

Closes GH-3436

**Risk class:** R4

## Gates run locally

- [x] `pnpm lint` and `pnpm typecheck`
- [x] the colocated tests of every touched file (`packages/sim` and `packages/app` whole: 15,096 passed), and the 28 tool
  test files that read the changed files (920 passed)
- [x] `pnpm test:determinism` three times, and `snapshot:witness`
- [x] `pnpm validate:data`, `pnpm validate:ui`

A sim-guard read found no invariant, hash or save format change. It found the two other ways the click reached the
aircraft and the glide case, all three fixed here with a test each.

## Domain skills consulted

None: `factory:verify --plan` lists none for these paths.

## Falsification

`rearm-click.test.ts`, five cases. Two were red before the fix and three before its second half. Eight mutations, each
red: the halt, the walk-along and the contact attack-move reaching the aircraft; nobody halted; the sim answering always
or never; the app never asking; the glide not covered.

## Release notes

Release-notes: none (never-shipped regression)

## Art and AI disclosure

None.

## Test plan

- [ ] CI

No versus or playtest reading taken: no shipped unit has a sortie.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01Xbu21c1Azq2z1STEjzGjEk
