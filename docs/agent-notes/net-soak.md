# `pnpm net:soak`: several rooms in one local relay (GH-1790, part of GH-913 and GH-1397)

`net:budget` (GH-913 L8) plays ONE room to the cap and reads its rows, its command log and its snapshot. The soak
plays fifteen at once, in one relay, in real time, and states every cap with its margin. Read
`relay-split.md` first for what the relay is in production; this note is what the soak is, what it covers and what
it does not.

```bash
pnpm net:soak                                   # the acceptance run: a little over 35 minutes
pnpm net:soak -- --maps=milh_flats_l --plays=heavy --cap-ticks=600 --tick-ms=10 --no-probes   # a smoke: seconds
```

NEVER RUNS IN CI, and no test starts it. `soak.test.ts` runs the same code small (a 5 ms tick and a 400-tick cap,
two 2 s drops); `soak-plan.test.ts` and `soak-host.test.ts` are the judge and the seat's parts, with literals.

## What it plays

| Part | Where | What it is |
|---|---|---|
| The relay | `local-relay.ts` | the real Worker routes (`handleMatch`) and the real `MatchRoom` over the fake Durable Object (`fake-do.ts`), in the orchestrator's process, on 127.0.0.1. One relay, every room |
| The seats | `soak-host.ts`, `soak-child.ts` | two in-process seats a room (`AgentClient`: the browser's own `buildMatchWorld`, `matchTick`, snapshot producer), in `--hosts` child processes (default 3, or cores less one), so no seat shares the relay's event loop. Tickets travel to a child on stdin only |
| The plan | `soak-plan.ts` | `defaultPlan()`: fifteen rooms, below |
| The judge | `soak-plan.ts` | `judgeRoom`, `judgeSoak`: pure, every cap beside its margin |
| The driver | `soak.ts` | opens the rooms, spawns the hosts, samples the relay, judges, writes `--out` (default the OS temp directory, never the repo) |

Rooms are real time (the room's own 50 ms tick, `--tick-ms` to compress), annihilation, mirror, KDF v KDF. Plays:

| Play | What the seats do | Ends |
|---|---|---|
| `idle` | nothing | the cap, 42,000 ticks |
| `heavy` | 120 orders a minute a seat, 30 ids each (`heavyPolicy`, 10 orders every 5 s call), kept near home | the cap |
| `mass-heavy` | `heavy`, with 150 living a side | the cap |
| `battle` | `rush`, the default forces | when it ends |
| `mass-battle` | `rush`, 150 a side | when it ends |

The maps: `milh_flats_l` and `wadi_tarfan_l` (96x96, the two maps of 96 or more the lobby offers) and `rujm_sawda`
(80x80). **A third map of 96 or more is not shipped**, so the third is Rujm at 80; say so wherever the soak is cited.
Each of the three has an idle, a heavy and a mass-heavy room that run the whole cap: **nine full-cap rooms** on three
maps (the bar is 8 on 3). Five battle rooms and one drop room make fifteen.

### 150 a side is a harness scenario, not a lobby one

A room's world is built from its config, and nothing a seat can send adds bodies: production is capped at 40 and 56,
and the default force is 15 a side. So `massWorld` fills each seat's OWN world, before tick 0 and in the same way in
both (the room's own force repeated in rings round each anchor, open tiles only, the pattern of `snapshot-witness.ts`'s
`stressWorld`). It is deterministic, so the two worlds agree; a snapshot carries the bodies, so a seat that comes back by
snapshot has them; a seat that fell back to a FULL replay would not, and its hash would differ. The soak fails that. The
bodies are in the sim's `entityCount`, so the lifetime-spawn line counts them (300 of 512 at the start).

## What it does to a seat

- **cut** (`Probe.kind`): the seat's socket is closed and every reconnect is refused for the drop's length
  (`cuttable`). The seat's own `WsTransport` retries each second until the line is back, keeping its world and asking
  the room for the log from its own clock. The outage the room saw is `reconnects.lastOutageMs`: the cut plus up to a
  second of the retry period, so a 59 s cut is read as about 59.1 s, and its margin to the 60 s forfeit is stated.
- **reload**: the whole client is released with no `bye`, and the drop later a NEW client takes the seat back through
  `AgentClient.connect` with `rejoin` (the snapshot GET, then a hello carrying `from`). The outcome is `rejoin`:
  `snapshot from tick N` is the pass; `full replay (<reason>)` is a failure.
- The plan's 5, 30 and 59 s cuts are on the three heavy rooms, the reloads on the three mass-heavy rooms, and the 61 s
  cut is on its own idle room (`wadi_tarfan_l`), which must END `forfeit` against the cut seat. FORFEIT_MS is wall
  time (`goneAtMs`), so these are real seconds.

## What it states

Per room: desyncs (each seat's transport, the room's ending, and the two worlds' `sim.hash()` at the same final tick);
how the room ended; the drop's outcome and margin; rows against design section 4 (`rowBounds`, real time only: a
compressed clock reports them and says it did not judge); command-log characters against `maxLogCmdChars` (2,800,000 at
35 minutes), failing over 90%; the largest stored snapshot (64 KiB gzip) and the largest world a seat encoded (1 MiB
raw, 64 KiB gzip), sampled every 6,000 ticks and at each end; lifetime spawns against the sim's capacity (512 on these
maps); the flow-field pool's high-water mark (`sim.flowFieldCount`, which never shrinks) against the snapshot
restore budget (64 MiB at 5 bytes a cell: 1,456 fields at 96x96, 2,097 at 80x80). The run's own cost: the relay's RSS,
the seat hosts' RSS and the relay's event-loop delay.

## What it does NOT cover

- **It is not workerd.** The relay is Node over a fake Durable Object (`local-relay.ts`'s header says how): a room's
  input gate is stricter than a real one's, and hibernation, the isolate's memory limit, alarm accuracy and Cloudflare's
  row accounting are not modelled. `relay-split.test.ts` is the only place the room runs in workerd (Miniflare). A
  soak under Miniflare would be a separate slice.
- **It is one machine.** The seats and the relay share four cores; the event-loop delay and the load average are
  printed so a reading can be discounted.
- **No field works, economy, win modes or flag set-up.** The rooms are annihilation mirrors. Those rooms carry other
  caps (the field-works stake-and-cancel churn throws `too many structures`, M0 audit on GH-920).
- **No production traffic**, no D1, no `wrangler`, no secret: the ticket secret is minted in memory.

## Falsification (the mutations, each run red, then the file put back)

33 one-line mutations of `soak-plan.ts` and `soak-host.ts`, run against the three test files: all 33 went red, after the
one that survived (the `blocked` guard in `massWorld`: no ring round a shipped anchor meets a wall) got a test that walls
off a checkerboard round the anchor first. The list is in the commit message of the tests. The end-to-end test also has a
room where one seat spawns the bodies and the other does not: the soak must FAIL it for a desync, and does.
