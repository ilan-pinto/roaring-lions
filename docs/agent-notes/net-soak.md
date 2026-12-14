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

## The first acceptance run (26 Nov 2026)

One machine (4 cores, Linux, Node 22), load 0.5 to 2.6, `pnpm net:soak` at the room's own 50 ms tick. Fifteen rooms
open at once; nine ran the whole 35 minutes (42,000 ticks) on `milh_flats_l`, `wadi_tarfan_l` and `rujm_sawda`:
**0 desyncs, every pair of final `sim.hash()` equal**, every cut and reload resumed, the 61 s cut forfeited. The run took
36.2 minutes. The relay held 197 MiB RSS at most, a seat host 262 MiB, and the relay's event-loop delay was p99 22 ms,
max 252 ms. The caps, worst room first (the table is the judge's own lines; the margins are to the cap):

| Cap | Worst reading | Of | Margin |
|---|---|---|---|
| rows, 35 minutes | 2,847 (heavy, milh_flats_l) | 4,655 busy; 2,555 idle | 1,808 |
| command-log characters | 1,306,643 (150-a-side heavy: 8,374 commands, 239 a minute for both seats) | 2,800,000 | 1,493,357 (53.3%) |
| stored snapshot, gzip | 27,594 B (150-a-side battle, wadi_tarfan_l) | 65,536 | 37,942 (57.9%) |
| a world encoded, raw | 420,842 B (150-a-side, wadi_tarfan_l) | 1,048,576 | 627,734 (59.9%) |
| lifetime spawns | **479 (150-a-side battle, milh_flats_l)** | 512 | **33 (6.4%)** |
| flow-field pool | 292 (150-a-side battle, wadi_tarfan_l) | 1,456 at 96x96 (2,097 at 80x80) | 1,164 |
| a drop, margin to the 60 s forfeit | cut 59 s read 59.25 s; reload 59 s read 59.15 s | 60 s | 0.75 s, 0.85 s |

**The lifetime-spawn line is the one that is close.** A 150-a-side mirror battle starts at 300 slots and ends at
475 to 489 of 512. What fills them is traced (a sim-only replay of the same world, attack-move at the enemy end every
10 s): every spawn after tick 0 is a `wounded_kdf` body, 189 in 6,000 ticks, 95 a side. `MAX_WOUNDED_PER_SIDE` (24)
caps the wounded ALIVE at once, not the bodies made; a slot is never reused, so a long fight spends slots at the rate
casualties are made. `Sim.spawn` throws `sim at capacity` at the limit (the wounded path checks and declines before it), so
a 150-a-side room with production on top would meet the limit sooner. This is the M0 audit's untraced "living rises
past the starting count".

A room that ends early is read the moment both seats have reported: its storage is wiped 120 s after it ends
(`PURGE_AFTER_MS`), and the first run, which read every room at its end, saw three battles and the 61 s room as empty with
the wipe's deletes counted in their rows (343 rows against a bound of 319). That is why `RelayReading` is taken at the
room's close.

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

## A cut seat and a desync always end somewhere (GH-2061, B5)

- **What a cut does.** The room forfeits a versus seat gone `FORFEIT_MS` (60 s) of wall time; a reconnect inside it cancels the
  forfeit, and one after it is answered with the log and then `ended forfeit` (`endedMsg`), so a seat cut for 5 or 30 s is live
  again, and one cut for 61 s reads its defeat the moment its link is back. Tests: `room-loop.test.ts` ("a seat cut for 5, 30 and
  61 s": the real `MatchRoom` and `WsTransport`s, the link failing under one seat) and `app/src/net/disconnect-result.test.ts` (the
  same three cuts as the player sees them: status line, result panel).
- **The seat whose own link is down** cannot hear the room, so it counts from its own drop (`WsTransport.outageSince`): "Connection
  lost: reconnecting. You forfeit the match in m:ss unless you are back", and past 60 s "the match has probably been forfeited. Still
  reconnecting; open the menu to leave." It never shows a result of its own: only the room knows (a silent link may not have been
  noticed yet), so the transport keeps trying and the panel comes with the room's `ended`.
- **A desync's Report is anonymous** (`desync-report.ts`: `desyncReporter`, `desyncNote`). It is still the player's Send (nothing leaves
  without it), a `pause` bug naming the room, the match time and the seat, and its form shows no contact field and no "Sent as tester" line (`desyncFeedback`; the player's saved draft contact is left
  alone for their next ordinary note) and it carries no contact,
  no tester label, player or session id, no replay, and none of the force, camera, feed, objectives or conduct. Having no id it is
  counted in the endpoint's `anonymous` bucket (100 a day) and the address's 10 a day; `feedback-ingest.test.ts` pins both.
  `desync-report-flow.test.ts` is the proof: a `desync` message into a real `WsTransport`, the Report button, the form, the POST,
  the body validated against `feedback.schema.json`.
