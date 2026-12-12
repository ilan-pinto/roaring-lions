# Relay capacity: what one room costs, and three ways to pay for it (GH-2060, Multiplayer B4)

Status: a DECISION FOR THE LEAD (ruling 4). Risk class R0: a design note and a measuring tool. Nothing in production changes, no wrangler, no secrets.
Reviewer: backend-engineer proposes; a fresh reviewer re-does the arithmetic with `pnpm net:capacity` (below) and the figures in section 5.

## 1. The decision

**Recommendation: stay on Workers Free, with the shipped caps, until the day public matchmaking is announced; take Workers Paid ($5 a month) before that announcement, not after it.**

Why, in three lines:

- On Free, one room costs about **1,500 rows written** in a 20-minute match, and Free allows 100,000 rows a day. That is **66 matches a day measured, 37 at the design's own bound** (the bound reads 37.6; the shipped cap was 38 a day, one above it, so a full day at the bound would have run about 1% over the allowance; GH-2154 lowered it to 37, 30 of them public). Rows bind first; duration (86 a day) is the floor under them, and DO requests (139 a day measured, with the alarms) are above both.
- On Paid the same match costs **about $0.0035** of usage, and the $5 base covers about **1,390 such matches a month (about 46 a day)** before any overage; DO requests run out first, and about a third of them are the room's watchdog alarms, not player traffic. Past that a month of 1,000 matches a day is **about $59**.
- Paid has no fixed ceiling on usage, but it does have **spending limits** (Durable Objects and Workers each have one; section 4, option B, says what they stop and what they do not). The daily caps stop being a wall and become the **spend ceiling**, so ruling 4 is two numbers: the plan, and the day cap that goes with it (section 4).

What I could NOT verify myself: every Cloudflare price and allowance below first came from a web-search summary of the pricing pages, because `developers.cloudflare.com` did not resolve from the container that wrote this (DNS failure). The factory manager then re-read the figures against the pages on 8 December and relayed corrections (the alarm requests, the spending limits, the limits figure); they are in this note, but I have not seen the pages. Section 5 lists each figure, its page and how it was read. The measured numbers (section 2) do not have that caveat.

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

1. **The heavy play is not a human.** It issues orders in bursts, so at most one command frame closes a batch each second (`room-core.ts` R36). The design's busy bound is 2.2 rows a second (a command in two different ticks of every second): 133 rows a minute, 2,660 for 20 minutes. No human match has been recorded. This is the largest unknown in the table below, which is why every row count appears twice.
2. **Node is not workerd.** The handler time (0.29 ms a game second, about 0.04 ms a message) is Node's; workerd's CPU cost for the same work, and the cost of the room's clock, are unmeasured here. They are far from every limit I know of (a Durable Object's soft limit is 1,000 requests a second; this room takes 7.6 plus a 0.2 a second alarm), but I have not seen it run.
3. **One room at a time.** `pnpm net:soak` (15 rooms in one local relay, 36 minutes) is the record of concurrency: 197 MiB RSS at most, event-loop delay p99 22 ms. It is a Node process, not a Durable Object isolate, so it says nothing about Cloudflare's per-isolate memory.
4. **Only the room.** The matchmaker, accounts, telemetry, feedback, `/api/account/*`, static assets and the D1 writes share the account's Worker request allowance and are NOT subtracted below.

## 3. The arithmetic, per match

Reproduce with `pnpm net:capacity` (`tools/src/net/relay-capacity.ts`; its test works every number below by hand from literals).

Per 20-minute match:

- **Durable Object requests** = 4 fixed (create, join, two seat upgrades) + 20 snapshot POSTs (one a minute) + incoming messages / 20 (Cloudflare bills 20 incoming WebSocket messages as one request) + **240 watchdog alarm invocations** (`WATCHDOG_MS` is 5,000 in `packages/worker/src/match/match-room.ts`, so a 20-minute match fires 1,200 / 5 = 240; each is a billed DO request). Idle: 360 + 4 + 20 + 240 = **624**. Heavy: 455 + 4 + 20 + 240 = **719**. Design bound: 420 + 4 + 20 + 240 = **684**. The first draft of this note left the alarms out (it read 384 and 479) and so understated every DO-request figure by a third; the public-matchmaking spec (3.1) said about 460, which is the no-alarm figure's neighbourhood.
- **Rows read** are billed too and do not bind: the room's reads are few beside its writes, and no allowance in this note runs out on them.
- **Duration** = 128 MB x 1,200 s = **150 GB-s**. The room keeps a clock running while a match plays, so it never hibernates; the whole match is billed. (35-minute cap match: 263 GB-s.)
- **Rows written**: idle 1,474, heavy 1,506 (measured), design bound 2,660 (= 133 a minute x 20).

What Free allows a day, by each resource (this room alone):

| 20-minute match | rows 100,000/day | duration 13,000 GB-s/day | DO requests 100,000/day | **binds** |
|---|---|---|---|---|
| idle, measured | 67.8 | 86.7 | 160.3 | rows: **67** |
| heavy, measured | 66.4 | 86.7 | 139.0 | rows: **66** |
| design bound (2.2 rows/s) | 37.6 | 86.7 | 146.2 | rows: **37** |
| 35-minute cap match, heavy | 37.9 | 49.5 | 79.6 | rows: **37** |
| 35-minute cap match, design bound | 21.5 | 49.5 | 83.8 | rows: **21** |

Free's rows bind in every row, so the alarm correction moves no Free result: it moves the DO-request column, and with it the Paid figures in section 4.

The spec's 69 idle and 38 busy a day were worked from the same two row rates; the measurement lands within 3% of the spec's idle figure (67 against 69). The shipped caps (37 rooms a day, 30 public, `ROOM_DAY_CAP_DEFAULT` and `ROOM_DAY_PUBLIC_CAP_DEFAULT` in `packages/worker/src/match/room-budget.ts`) are set from the design bound for a 20-minute match, whose figure is 37.6: the cap was 38, one above it, until GH-2154 lowered it to 37 (pinned against `freeMatchesPerDay` in `tools/src/net/relay-capacity.test.ts`). **A 35-minute match at the design bound is 21 a day**, so the cap is only safe if most matches end well before the cap (the spec's own assumption).

## 4. Options

All three keep the room design as it is. Costs are USD for a 30-day month, usage only, for 20-minute heavy matches (1,506 rows, 719 DO requests, 150 GB-s each); the table of other days is in `pnpm net:capacity`.

### A. Stay on Workers Free, with the shipped caps

- **Cost:** $0.
- **Capacity:** 37 to 38 matches a day by the bound the caps were built on (up to 66 if humans order as sparsely as the harness does), 30 of them public. The 39th match of a day is refused with "busy".
- **For:** no money, no new failure mode: the day cap is a hard stop that cannot overspend.
- **Against:** a launch day is the day this fails. A single streamer's afternoon is more than 38 matches. The cap also counts the whole fleet: one busy region uses everyone's allowance. The refusal is the product's first impression on that day.
- **Fits:** a closed or invite-only period.

### B. Workers Paid, $5 a month, with the day cap raised to a spend ceiling

- **Cost:** $5 base. Usage per match is about **$0.0035** (duration 150 GB-s at $12.50 a million = $0.0019; rows $0.0015 past the included 50 million a month; DO requests 719 at $0.15 a million = $0.0001, alarms included). The $5 covers about **1,390 heavy matches a month (about 46 a day)** before any overage, and DO requests run out first, then duration. Monthly totals for 20-minute heavy matches (usage as metered; Cloudflare bills requests and duration per million and **rounds up to the next million**, so a real invoice can read up to $0.15 and $12.50 higher on those two lines; the tool does not round):

  | matches a day | month |
  |---|---|
  | 30 | $5.00 |
  | 100 | $5.80 |
  | 300 | $17.70 |
  | 1,000 | $59.34 |
  | 3,000 | $263.85 |

  Duration is the cost driver (86% of the 1,000-a-day bill, $51.25 of $59.34), not rows or requests. The 3,000-a-day line is the first where rows (the 50 million included) are exceeded. Not in these totals: SQLite storage (5 GB-month included, then $0.20 a GB-month; a room's rows are purged after the match, so it is far under), and the Worker and D1 requests of the rest of the account, which are on the same bill and are not subtracted.
- **Capacity:** no daily wall from the room. The room's own ceiling is a Durable Object's soft limit (about 1,000 requests a second against 7.6 here); each match is its own object, so matches do not share it. The room alone does not approach it.
- **For:** the plan costs less than a lunch and removes the launch-day cliff. The relay split (GH-1397, a separate Worker bound by `script_name`, public-matchmaking spec section 6 Q9) is already designed for it and keeps the main Worker's allowance and its bill separate.
- **Against:** usage is billed past the allowances; a bug that leaves rooms open, or an attack on room creation, is billed. Mitigations, in the order they bite:
  1. The day cap, kept as a number and set by this ruling (below), and the per-IP cap (10 a day) that already exists.
  2. **Spending limits.** Durable Objects and Workers each have one (Cloudflare docs: `durable-objects/platform/spend-management` and `workers/platform/spend-management`). When one is reached, new rooms, alarms and SQL writes are blocked; **live WebSockets are not cut** (a match in progress keeps its sockets, so an attack that opens many rooms is stopped but a long-lived room keeps accruing duration). It is **not a guarantee of a maximum invoice** (Cloudflare says so), and the limits are **per account**, so the telemetry Worker, accounts and the rest share the one number. Duration is 86% of the bill, which is the line a runaway match grows fastest. Setting a limit is a dashboard action for the lead, not something this repo does.
  3. Cloudflare's own billing alert.
- **The cap this ruling should set:** 300 matches a day, public 250. That is **$17.70 a month at the cap** (by the table), so a runaway day costs a known amount. 1,000 would be $59.34.

### C. Self-host the relay on a small VPS

- **Cost:** roughly 4 to 6 euros a month for the smallest Hetzner cloud server. **The price is unverified, and so is the whole option:** the figure is from blog posts that disagree with each other, and the plan name has changed; I did not read hetzner.com. Check it before using it.
- **Capacity:** `net:soak` ran 15 rooms in one Node process at 197 MiB RSS, 36 minutes, p99 event-loop delay 22 ms, so one small server holds tens of rooms; the real ceiling is not measured.
- **For:** a fixed price whatever happens, with no per-match billing.
- **Against:** it is a different product. TLS, process supervision, patching, a database for the rows the room writes (the room is built on Durable Object storage), the matchmaker's coordination and the account bindings would all be built and run by us. `local-relay.ts` is a test harness, not a server. This is weeks of work to save a bill measured in single dollars at any volume this game can reach in its first year.
- **Fits:** nothing here. Listed so the lead can strike it.

### A lever, not an option: batch cadence

Rows bind Free's day. `BATCH_TICKS` 20 (one batch a second) is half the rows at 40, and on Free would move the bound from rows to duration (86 a day for 20-minute matches). It costs latency on every command and changes `MatchRoom`'s wire behaviour, a sim-adjacent protocol change; I do not recommend it, and it is not needed on Paid.

## 5. Where every number comes from

**Measured here** (section 2): incoming and outgoing messages and bytes a second, rows a minute, handler time, by `pnpm net:budget`; 15-room soak from `pnpm net:soak`, 26 November, 4 cores.

**From this repo, not re-measured:** the shipped caps (`room-budget.ts`); 100,000 Worker requests a day on Free and the "69 idle, 38 busy, 86 duration" figures (public-matchmaking spec 3.1); BATCH_TICKS 20, a snapshot a minute, the watchdog alarm every 5 s (`match-room.ts`).

**Cloudflare, first read by search summary on 8 December 2026 (not the pages), then re-read against the pages the same day by the factory manager, who relayed the result:** I have not seen the pages myself; the summaries had said "sources differ slightly".

| Figure | Value | Page |
|---|---|---|
| Free: DO requests a day | 100,000 | `https://developers.cloudflare.com/durable-objects/platform/pricing/` |
| Free: DO duration a day | 13,000 GB-s, billed at 128 MB | same |
| Free: SQLite rows written a day | 100,000 | `https://developers.cloudflare.com/durable-objects/platform/pricing/` (storage section) |
| WebSocket billing | connection = 1 request; incoming messages 20 to 1; outgoing and pings free; duration billed while a socket is accepted and the object has not hibernated | same |
| Alarms | each alarm invocation is one DO request (240 in a 20-minute match at the 5 s watchdog) | same |
| Billing granularity | requests and duration are billed per million, rounded up to the next million | same |
| Paid: SQLite storage | 5 GB-month included, then $0.20 a GB-month | same |
| Spending limits | DO and Workers each have one; block new rooms, alarms and SQL writes, not live sockets; no guaranteed maximum invoice; per account | `durable-objects/platform/spend-management`, `workers/platform/spend-management` |
| Paid: base | $5 a month | `https://developers.cloudflare.com/workers/platform/pricing/` |
| Paid: DO requests | 1,000,000 included, then $0.15 a million | durable-objects pricing |
| Paid: duration | 400,000 GB-s included, then $12.50 a million GB-s | durable-objects pricing |
| Paid: rows written | 50 million included, then $1.00 a million | durable-objects pricing (storage) |
| Soft limit per object | 1,000 requests a second | `https://developers.cloudflare.com/durable-objects/platform/limits/` |
| Hetzner (option C only) | about 4 to 6 euros a month | blog posts; not the vendor |

**To confirm before ruling** (one pass over three pages): that the Free daily figures and the Paid inclusions above are current, and that the WebSocket 20:1 rule and "outgoing is free" still hold. (An earlier draft quoted a 200 to 500 requests a second figure for a write-heavy object; it has been dropped, the official soft limit being 1,000 a second.)

## 6. What would change the recommendation

- A recorded human match with **more than 2.2 rows a second** moves every Free figure down, and the cap with it. `pnpm net:budget` has no human mode; the first beta match's `matchLog` rows are the evidence (balance item B7).
- workerd showing **an unexpected CPU cost** for the room's clock. Run a staging match under the relay split (GH-1397) and read the Worker's own metrics; I did not.
- The pricing pages **differing from the table above**. The tool takes its figures from one table, `PRICES` in `tools/src/net/relay-capacity.ts`: change them there and `pnpm net:capacity` reruns the whole note.

## 7. How this was falsified

The harness change (`trafficOf`, `trafficRates`) was mutated eight times (drop the incoming tally, drop the outgoing tally, wrong bytes, wrong type default, no handler time, wrong by-type bytes, wrong game-second divisor, swapped in and out), all red. The arithmetic (`relay-capacity.ts`) was mutated twelve times (no 20:1 divisor, duration in minutes, 256 MB billing, rows halved, `binds` picking the largest, 31-day month, overage ignoring the allowance, per-thousand pricing, wrong GB-s price, no fixed requests, no snapshot requests, rounding instead of flooring), all red against the hand-worked literals in `relay-capacity.test.ts`. The alarm correction added eight more (no alarm term, watchdog period 10 s, alarms from minutes not seconds, the match list reordered, the design-bound row dropped, the `main()` text without the alarm count, a wrong GB-s price, a rounded heavy message rate), all red; `relay-capacity.test.ts` also reads `WATCHDOG_MS` out of `match-room.ts`, so the worker's period and this tool's cannot drift apart unseen.
