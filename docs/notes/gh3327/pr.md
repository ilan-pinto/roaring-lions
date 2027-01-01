# tools(GH-3327): how long the game stalls when a building falls in a very large battle

Closes GH-3327

Part of GH-161. A measurement only: `packages/sim` is unchanged, no shipped map changes, and nothing changes for a player.

**Risk class:** R7 (tools and docs)

## The answer

At 300 units a step in which a building falls took 14-18 ms for the middle building and up to 26 ms for the worst, against
9.5-11 ms for a quiet step and a 50 ms budget. 64x64 was no worse than 48x48. 196-228 routes were repaired in that one step,
usually with 0-3 of them rebuilt in full (19 in one case). No fix slice is worth filing yet. The table, the machine and what
was not measured are in `docs/agent-notes/scaling-debts.md`.

Read again after joining `dev` eacd35119, on another machine: every count is the same, and the worst step was 21 ms.

## What is here

- `tools/src/perf/collapse-stall.ts`: a sibling of `map64-spike.ts`, on its maps, roster and orders (its `registerTunnels`
  is now exported). Counts and repair time come from wrapping `FlowField` from outside; step times come from unwrapped runs,
  all taken before anything is wrapped.
- It refuses to print when a removal repaired no route, when a wrapped run ends on another hash than its bare run, or when
  the two worlds are not 48x48 and 64x64.
- `tools/src/perf/collapse-stall.test.ts`: six tests.

Run it in `tools/` (CPU only, no graphics card, about 3 minutes):

```bash
npx tsx src/perf/collapse-stall.ts --runs=9
```

## Acceptance (GH-3327)

- A sibling scene removes one standing structure after a large scattered order, on 48x48 and 64x64: yes, every structure in turn.
- Prints step time, routes repaired, full rebuilds, tiles flipped, from outside the sim: yes.
- Refuses a table with no route repaired, seen failing with the removal left out: yes (spec and mutation).
- Wrapped and bare runs end on the same hash: yes, checked on every reading.
- Numbers, machine, load and the fix-slice line in `scaling-debts.md`: yes.
- `packages/sim` and shipped maps unchanged: yes.
- GH-2779 has not merged, so this is read on today's build and repair.

## Falsified

Each mutation of the tool turned the spec red: the removal left out (1 test), a wrap that skips the repair (2), rebuilds not
counted (1), rebuilds also counted as builds (1), the refusal off (1), the hash check off (1), the class not put back (1).

Three of them were run again on the joined tree (the refusal off, rebuilds not counted, the hash check off), each red.

## Domain skills consulted

None: a timing of the game step, with nothing about how anything looks or moves.

## Release notes

Release-notes: none (tooling)

🤖 Generated with [Claude Code](https://claude.com/claude-code)
