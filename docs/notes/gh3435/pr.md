# sim(GH-3435): the hold after a breach or a repair ends only once the squad has stepped away

## Summary

After a breach (or a repair order) a demolisher is held from setting a charge of its own. The hold ended as soon as an
order was given, so a squad that stopped to fire at the door levelled the house. An order now moves it to demolition
mode 3, still held, and the hold ends once no standing building it could level unasked is within 2.5 tiles. A
`demolish` order still ends it at once; `halt`, a held stance and a fire order keep it.

No new saved column: `demoMode` takes a fourth value and restore accepts it. A build without this change refuses a save
that holds 3, so the join needs a new epoch. The epoch record is untouched.

Closes GH-3435

**Risk class:** R4

## For the manager to rule on

1. **2.5 tiles, not the 2 tile reach.** With 2, a squad stopped at the edge of reach walked out to 2.14 round a corner,
   lost the hold, came back and levelled the house. A squad between 2 and 2.5 is out of reach and still held.
2. **The hold covers every building, not only the breached one**, so in a dense town it can follow a squad from house to
   house until it gets an explicit `demolish`. A sim-guard read (at the 2 tile radius, by connected open tiles, not
   walked routes) put 69 houses of `khan_rafid_2` and 58 of `mina_sahil_4` in one such cluster. Remembering the one
   building instead needs a new saved and hashed column, and the refused-door case needs the second house covered.
3. **A far second house is not covered.** A squad that walks clear and is then refused at another house's door levels
   it, as a squad with no breach history does.

## Also seen, not changed

- A breach cancelled mid-way by a move order still leaves no hold at all, so an attack-move there can level the house.
- A demolisher aboard a parked carrier levels a house beside it, with or without a breach. It is on `dev` today
  (checked with a probe) and could take its own issue.
- Versus and playtest: no reading taken. No scripted plan or mission sends a breach or repair order, so the playtest does
  not reach the new code. A versus repair arm would, if wanted.

## Gates run locally

- [x] `pnpm lint` and `pnpm typecheck` (lint found one assertion in the new test; fixed in the last commit, then lint,
  types and that file again)
- [x] the colocated tests of every touched file: `packages/sim`, `net`, `app`, `worker`, `tools/src/net` (20,302 passed)
  and the 14 tool test files that read the changed files (768 passed)
- [x] `pnpm test:determinism` three times (210 passed each), no pin moved; `snapshot:witness` OK
- [x] `pnpm validate:data`

A sim-guard read of the first commit found the radius and carrier-halt faults fixed by the second, which was not
re-read.

## Domain skills consulted

None.

## Falsification

`breach-hold.test.ts`, 18 cases. Both of the issue's cases, plain and queued, were red before the fix. 17 mutations,
each red: the order or the queued leg ending the hold at once; the queued leg leaving it as it was; never released;
released at 2 tiles or only at 3; `halt` leaving mode 3; a carried `halt` holding again; fences counting; a friendly-held
house not counting; mode 3 not held; a prisoner keeping a hold; restore refusing 3; and each of the four exclusions of
the automatic search dropped.

Five tests in `player-breach.test.ts` pinned the old behaviour (a 0.2 tile step released the squad). They now expect it
held there and released once clear. One restore case used 3 as its bad value and now uses 4.

## Release notes

Proposed line, for the lead's approval, then as `data/release-notes/next.d/GH-3435.json`:

> Combat Engineers that have breached a building no longer bring it down when they stop beside it to fire.

## Art and AI disclosure

None.

## Test plan

- [ ] CI

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01Xbu21c1Azq2z1STEjzGjEk
