# Relay capacity: what one room costs, and three ways to pay for it (GH-2060, Multiplayer B4)

Status: a DECISION FOR THE LEAD (ruling 4). Risk class R0: a design note and a measuring tool. Nothing in production changes, no wrangler, no secrets.
Reviewer: backend-engineer proposes; a fresh reviewer re-does the arithmetic with `pnpm net:capacity` (below) and the figures in section 5.

## 1. The decision

**Recommendation: stay on Workers Free, with the shipped caps, until the day public matchmaking is announced; take Workers Paid ($5 a month) before that announcement, not after it.**

Why, in three lines:

- On Free, one room costs about **1,500 rows written** in a 20-minute match, and Free allows 100,000 rows a day. That is **66 matches a day measured, 37 at the design's own bound** (the shipped cap is 38 a day, 30 of them public). Rows bind first; duration (86 a day) is the floor under them.
- On Paid the same match costs **about $0.0035** of usage, and the $5 base covers about **2,085 such matches a month (about 69 a day)** before any overage. Past that a month of 1,000 matches a day is **about $58**.
- Paid has no hard stop. The daily caps stop being a wall and become the **spend ceiling**, so ruling 4 is two numbers: the plan, and the day cap that goes with it (section 4).

What I could NOT verify: every Cloudflare price and allowance below comes from a web-search summary of the pricing pages, because `developers.cloudflare.com` did not resolve from the container that wrote this (DNS failure). Section 5 lists each figure, its page and how it was read. **Re-read those pages before ruling.** The measured numbers (section 2) do not have that caveat.

## 2. What was measured, and under what conditions

`pnpm net:budget` runs a headless paced match through the real Worker routes and the real `MatchRoom` over `tools/src/net/fake-do.ts`. This note adds a counter to the harness (`LocalRelay.trafficOf`, `budget-measure.ts`'s `trafficRates`): messages and bytes in and out per room, by message type, plus the time the room's handler took.

Conditions, all of them:

| | |
|---|---|
| Machine | one 4-core Linux container (the cloud session), Node v22.23.5, no GPU involved |
| Relay | the local relay in `tools/src/net/local-relay.ts`, loopback only; **not workerd, not Cloudflare** |
| Match | `rujm_sawda`, two seats (`--play` idle and heavy), paced rounds at `--tick-ms=2`, `--cap-ticks=12000` (10 game minutes at 20 ticks a second) |
| Commands | `pnpm net:budget -- --map=rujm_sawda --play=idle --cap-ticks=12000 --out=<json>` and the same with `--play=heavy` |
| Counted per | game second (ticks / 20), so the pace of the harness does not move the rates; row counts use the harness's real-time substitution for the watchdog alarm (`realTimeRows`) |
| Date | 8 December 2026 |

Results, per game second, both seats together (from the 12,000-tick runs; a 2,400-tick heavy run read 7.56 incoming a second, so the rate is steady):

| | idle | heavy |
|---|---|---|
| Incoming messages (billable) | **6.00 /s** (172 B/s) | **7.59 /s** (353 B/s) |
| of which: ack | 4.0 /s (2 a second per seat) | 4.0 /s |
| of which: hash | 2.0 /s (1 a second per seat) | 2.0 /s |
| of which: cmd | 0 | 1.6 /s |
| Outgoing messages (not billed) | 42.0 /s (1,460 B/s) | 42.0 /s (1,824 B/s) |
| of which: frame | 40 /s (2 seats x 20 ticks) | 40 /s |
| Room handler time | 0.28 ms per game second | 0.29 ms per game second |
| SQLite rows written, per 10 min at real-time pacing | 737 (73.7 a minute) | 753 (75.3 a minute) |

(The incoming count is 6 and 7.6 a second because each seat sends two acks and a state hash every second and the harness's heavy play adds commands. Frames are the big number on the way out; Cloudflare does not bill outgoing messages.)

Heavy rows, measured by category over its run: batch 616, snapshot 9, alarm 8, state 4 (641 at the harness pace; 753 once the alarm rows are the real-time ones). The 26 November record on the 222-structure map, 35 game minutes at the cap: idle 2,562 rows, heavy 2,671 (`docs/agent-notes/maps-and-terrain-design.md`).

**What the measurement does not say.**

1. **The heavy play is not a human.** It issues orders in bursts, so at most one command frame closes a batch each second (`room-core.ts` R36). The design's busy bound is 2.2 rows a second (a command in two different ticks of every second): 133 rows a minute, 2,640 for 20 minutes. No human match has been recorded. This is the largest unknown in the table below, which is why every row count appears twice.
2. **Node is not workerd.** The handler time (0.29 ms a game second, about 0.04 ms a message) is Node's; workerd's CPU cost for the same work, and the cost of the room's clock, are unmeasured here. They are far from every limit I know of (a Durable Object's soft limit is about 1,000 requests a second; this room takes 7.6), but I have not seen it run.
3. **One room at a time.** `pnpm net:soak` (15 rooms in one local relay, 36 minutes) is the record of concurrency: 197 MiB RSS at most, event-loop delay p99 22 ms. It is a Node process, not a Durable Object isolate, so it says nothing about Cloudflare's per-isolate memory.
4. **Only the room.** The matchmaker, accounts, telemetry, feedback, `/api/account/*`, static assets and the D1 writes share the account's Worker request allowance and are NOT subtracted below.

## 3. The arithmetic, per match

Reproduce with `pnpm net:capacity` (`tools/src/net/relay-capacity.ts`; its test works every number below by hand from literals).

Per 20-minute match:

- **Durable Object requests** = 4 fixed (create, join, two seat upgrades) + 20 snapshot POSTs (one a minute) + incoming messages / 20 (Cloudflare bills 20 incoming WebSocket messages as one request). Idle: 7,200 / 20 = 360, so **384**. Heavy: 9,108 / 20 = 455, so **479**. The public-matchmaking spec (3.1) says about 460; this agrees.
- **Duration** = 128 MB x 1,200 s = **150 GB-s**. The room keeps a clock running while a match plays, so it never hibernates; the whole match is billed. (35-minute cap match: 263 GB-s.)
- **Rows written**: idle 1,474, heavy 1,506 (measured), design bound 2,660 (= 133 a minute x 20).

What Free allows a day, by each resource (this room alone):

| 20-minute match | rows 100,000/day | duration 13,000 GB-s/day | DO requests 100,000/day | **binds** |
|---|---|---|---|---|
| idle, measured | 67.8 | 86.7 | 260.4 | rows: **67** |
| heavy, measured | 66.4 | 86.7 | 208.6 | rows: **66** |
| design bound (2.2 rows/s) | 37.6 | 86.7 | 225.2 | rows: **37** |
| 35-minute cap match, heavy | 37.9 | 49.5 | 119.6 | rows: **37** |
| 35-minute cap match, design bound | 21.5 | 49.5 | 129.2 | rows: **21** |

The spec's 69 idle and 38 busy a day were worked from the same two row rates; the measurement lands within 3% of the spec's idle figure (67 against 69). The shipped caps (38 rooms a day, 30 public, `ROOM_DAY_CAP_DEFAULT` and `ROOM_DAY_PUBLIC_CAP_DEFAULT` in `packages/worker/src/match/room-budget.ts`) are the design bound for a 20-minute match. **A 35-minute match at the design bound is 21 a day**, so the cap is only safe if most matches end well before the cap (the spec's own assumption).

## 4. Options

All three keep the room design as it is. Costs are USD for a 30-day month, usage only, for 20-minute heavy matches (1,506 rows, 479 DO requests, 150 GB-s each); the table of other days is in `pnpm net:capacity`.

### A. Stay on Workers Free, with the shipped caps

- **Cost:** $0.
- **Capacity:** 37 to 38 matches a day by the bound the caps were built on (up to 66 if humans order as sparsely as the harness does), 30 of them public. The 39th match of a day is refused with "busy".
- **For:** no money, no new failure mode: the day cap is a hard stop that cannot overspend.
- **Against:** a launch day is the day this fails. A single streamer's afternoon is more than 38 matches. The cap also counts the whole fleet: one busy region uses everyone's allowance. The refusal is the product's first impression on that day.
- **Fits:** a closed or invite-only period.

### B. Workers Paid, $5 a month, with the day cap raised to a spend ceiling

- **Cost:** $5 base. Usage per match is about **$0.0035** (duration 150 GB-s at $12.50 a million = $0.0019; rows $0.0015 past the included 50 million a month; DO requests $0.0001 past the included million). The $5 covers about **2,085 heavy matches a month (about 69 a day)** before any overage, and DO requests run out first, then duration. Monthly totals for 20-minute heavy matches:

  | matches a day | month |
  |---|---|
  | 30 | $5.00 |
  | 100 | $5.69 |
  | 300 | $17.37 |
  | 1,000 | $58.26 |
  | 3,000 | $260.61 |

  Duration is the cost driver (88% of the 1,000-a-day bill), not rows. The 3,000-a-day line is the first where rows (the 50 million included) are exceeded.
- **Capacity:** no daily wall from the room. The room's own ceiling is a Durable Object's soft limit (about 1,000 requests a second against 7.6 here); each match is its own object, so matches do not share it.
- **For:** the plan costs less than a lunch and removes the launch-day cliff. The relay split (GH-1397, a separate Worker bound by `script_name`, public-matchmaking spec section 6 Q9) is already designed for it and keeps the main Worker's allowance and its bill separate.
- **Against:** there is no hard stop on usage; a bug that leaves rooms open, or an attack on room creation, is billed. Mitigation is the day cap, kept as a number and set by this ruling (below), plus the per-IP cap (10 a day) that already exists and Cloudflare's own billing alert.
- **The cap this ruling should set:** 300 matches a day, public 250. That is **$17 a month at the cap** (by the table), so a runaway day costs a known amount. 1,000 would be $58.

### C. Self-host the relay on a small VPS

- **Cost:** roughly 4 to 6 euros a month for the smallest Hetzner cloud server. **Unverified:** the figure is from blog posts that disagree with each other, and the plan name has changed; check hetzner.com before using it.
- **Capacity:** `net:soak` ran 15 rooms in one Node process at 197 MiB RSS, 36 minutes, p99 event-loop delay 22 ms, so one small server holds tens of rooms; the real ceiling is not measured.
- **For:** a fixed price whatever happens, with no per-match billing.
- **Against:** it is a different product. TLS, process supervision, patching, a database for the rows the room writes (the room is built on Durable Object storage), the matchmaker's coordination and the account bindings would all be built and run by us. `local-relay.ts` is a test harness, not a server. This is weeks of work to save a bill measured in single dollars at any volume this game can reach in its first year.
- **Fits:** nothing here. Listed so the lead can strike it.

### A lever, not an option: batch cadence

Rows bind Free's day. `BATCH_TICKS` 20 (one batch a second) is half the rows at 40, and on Free would move the bound from rows to duration (86 a day for 20-minute matches). It costs latency on every command and changes `MatchRoom`'s wire behaviour, a sim-adjacent protocol change; I do not recommend it, and it is not needed on Paid.

## 5. Where every number comes from

**Measured here** (section 2): incoming and outgoing messages and bytes a second, rows a minute, handler time, by `pnpm net:budget`; 15-room soak from `pnpm net:soak`, 26 November, 4 cores.

**From this repo, not re-measured:** the shipped caps (`room-budget.ts`); 100,000 Worker requests a day on Free and the "69 idle, 38 busy, 86 duration" figures (public-matchmaking spec 3.1); BATCH_TICKS 20, a snapshot a minute, the watchdog alarm every 5 s (`match-room.ts`).

**Cloudflare, read by search summary on 8 December 2026, NOT from the pages:** none of these has been confirmed against the page itself, and the summaries said "sources differ slightly".

| Figure | Value | Page |
|---|---|---|
| Free: DO requests a day | 100,000 | `https://developers.cloudflare.com/durable-objects/platform/pricing/` |
| Free: DO duration a day | 13,000 GB-s, billed at 128 MB | same |
| Free: SQLite rows written a day | 100,000 | `https://developers.cloudflare.com/durable-objects/platform/pricing/` (storage section) |
| WebSocket billing | connection = 1 request; incoming messages 20 to 1; outgoing and pings free; duration billed while a socket is accepted and the object has not hibernated | same |
| Paid: base | $5 a month | `https://developers.cloudflare.com/workers/platform/pricing/` |
| Paid: DO requests | 1,000,000 included, then $0.15 a million | durable-objects pricing |
| Paid: duration | 400,000 GB-s included, then $12.50 a million GB-s | durable-objects pricing |
| Paid: rows written | 50 million included, then $1.00 a million | durable-objects pricing (storage) |
| Soft limit per object | about 1,000 requests a second | `https://developers.cloudflare.com/durable-objects/platform/limits/` |
| Hetzner (option C only) | about 4 to 6 euros a month | blog posts; not the vendor |

**To confirm before ruling** (one pass over three pages): that the Free daily figures and the Paid inclusions above are current; that the WebSocket 20:1 rule and "outgoing is free" still hold; and, for the soft limit, that nothing lower applies to storage writes (the search summary quoted 200 to 500 a second for a write-heavy object, which this room, at 1.2 to 2.2 rows a second, is far under).

## 6. What would change the recommendation

- A recorded human match with **more than 2.2 rows a second** moves every Free figure down, and the cap with it. `pnpm net:budget` has no human mode; the first beta match's `matchLog` rows are the evidence (balance item B7).
- workerd showing **an unexpected CPU cost** for the room's clock. Run a staging match under the relay split (GH-1397) and read the Worker's own metrics; I did not.
- The pricing pages **differing from the table above**. The tool takes its figures from one table, `PRICES` in `tools/src/net/relay-capacity.ts`: change them there and `pnpm net:capacity` reruns the whole note.

## 7. How this was falsified

The harness change (`trafficOf`, `trafficRates`) was mutated eight times (drop the incoming tally, drop the outgoing tally, wrong bytes, wrong type default, no handler time, wrong by-type bytes, wrong game-second divisor, swapped in and out), all red. The arithmetic (`relay-capacity.ts`) was mutated twelve times (no 20:1 divisor, duration in minutes, 256 MB billing, rows halved, `binds` picking the largest, 31-day month, overage ignoring the allowance, per-thousand pricing, wrong GB-s price, no fixed requests, no snapshot requests, rounding instead of flooring), all red against the hand-worked literals in `relay-capacity.test.ts`.
