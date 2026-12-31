# sim(GH-3435): a team aboard a carrier works no charge

## Summary

A carried unit holds its carrier's position, so a charge could be worked from inside one. A demolisher in a parked
carrier levelled the house beside it, one in a hovering helicopter the house under it, and a team aboard could be given
a demolish or breach order and work it from there.

**What an order does for a team aboard: it is refused,** silently and per unit, as `garrison`, `defuse`, `construct` and
`repair` already are. The rest of a selection takes it, and nothing is kept for after dismounting. A charge the team
already holds (only a save from before this can) waits until it is on the ground. The automatic demolition counts
nothing while aboard. A team in a building is unchanged: `demolish` still takes it out.

The tunnel charge had the same hole and is fixed the same way, in its own commit (`e2f5e9287`) so it can be left out.

**Risk class:** R4. Stacked on `claude/gh3435-breach-hold`.

## Gates run locally

- [x] `pnpm lint` and `pnpm typecheck`
- [x] `packages/sim`, `net`, `app`, `worker`, `tools/src/net` and the versus suites (20,578 passed, 980 files), and the
  14 tool test files that read `sim.ts` (768 passed)
- [x] `pnpm test:determinism` three times, no pin moved; `snapshot:witness` OK
- [x] `pnpm validate:data`
- [x] `pnpm playtest` passes. **No shipped plan uses it:** on a copy that logs each of the four new checks, the playtest
  logged nothing, and the new tests make all four log.

## Falsification

`aboard-charge.test.ts`, 10 cases. Eight were red before the fix; the two garrisoned-team cases pass both ways and guard
against refusing too much. Eight mutations, each red: a carried team counting; only an unordered one waiting; the order
taken aboard, or a breach only; the refusal dropping the whole selection, or naming a garrisoned team; the tunnel order
taken aboard; a carried tunnel count running.

## Saves and epoch

No column and no save format change. The behaviour changes, so it goes in the same new epoch as the first GH-3435 part.

## Release notes

Proposed line, for the lead's approval:

> Combat Engineers riding in a vehicle or helicopter no longer bring down the buildings beside them.

## Domain skills consulted

None.

## Art and AI disclosure

None.

## Test plan

- [ ] CI

🤖 Generated with [Claude Code](https://claude.com/claude-code)
