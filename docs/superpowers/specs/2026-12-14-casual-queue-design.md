# The casual matchmaking queue, as it can be built now (GH-687, slice B3): a design for the lead

**Status:** a design for the lead's review. No code, no migration, no wrangler change, no secret. Risk class R5 when built.
**Read against:** `origin/dev` `1e4194c28` (14 Dec 2026).
**Builds on, and does not repeat:** the public-matchmaking design (`2026-10-28-public-matchmaking-design.md`, "the PM design")
and the ranked-queue design (`2026-11-17-ranked-queue-design.md`, "the ranked design"). Where this note is silent, those stand.
**Sources:** GH-687 and its comments (the lead's rulings of 28 Oct, 29 Nov and 30 Nov), GH-205, GH-1399, GH-2060 (ruling 4,
PR 2131 and `2026-12-08-relay-capacity-options.md`, "the relay note"), GH-2061 (PR 2100), GH-2045, the commercial-readiness
plan (`docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md`, slice B3), the network game design
(`2026-10-10-network-game-design.md`), the chat-safety design (`2026-11-16-versus-chat-safety-design.md`),
`docs/agent-notes/shell-and-ui.md` (Accounts A1, A2, A3 and G), and the code named in each section.
**Out of scope:** a rating (the ranked design, GH-1399), Sarim v Sarim, 2v2 (GH-691), spectators, an authoritative server sim.

Issues are written GH-NNN and pull requests "PR NNN".

---

## 0. In one page

- **Recommendation: Option A (section 8).** A members-only, unrated casual queue in one `Matchmaker` Durable Object in the game
  Worker, on Workers Free as ruling 4 decided. It costs **$0 a month** and holds **at most 22 public matches a day**: the shipped
  30 places shared with guest friend rooms, split 22 and 8 (Q3). Build it now behind a closed `flags.casual` row, open it to the lead's testers, and **do not announce it
  until the lead takes Workers Paid** (ruling 4's own condition). Until slice 4 ships, the switch has no "open to all"
  setting at all: `'testers'` admits only the members on an admin-kept allow-list, and `'open'` is read as `'testers'`
  (the lead's ruling "A + B", 14 Dec; §7 item 5).
- **It does not need GH-205.** Public rooms are standard kit since GH-2045, so a brigade never changes the fight, and versus pays
  no coins. A member's brigade is already held by the server (`brigade_state`, GH-1680), so it cannot be edited in a browser. It
  is still earned from mission wins the client reports. The only lie that hurts is a LOW level, and a member's level can only
  rise. So brigade level becomes a soft preference inside the first 30 seconds of a search, never a constraint (section 2).
- **A Durable Object, not D1, holds the queue.** A D1 queue would have to be polled. At 10 waiting players, polling every 3 s
  costs 2.9 times Free's daily Worker requests; at 1,000 it costs 288 times. The object costs about 1.7 DO requests and at most
  1 row per player who queues (section 3). Every invocation stays at or under 34 of the 50 D1 queries this repository allows: the pairing alarm's ceiling;
  the upgrade is at most 7 (§3.3).
- **On Free the matches are the cost, not the queue.** At 10 players waiting at once, with a 60 s wait, the queue makes about 5
  matches a minute. That spends the 30 public places in **6 minutes**; at 100 players, 36 seconds; at 1,000, under 4 seconds.
  The queue alone fits Free all day at 10 players, for 9.8 hours at 100 and for 1 hour at 1,000 (section 4).
- **A public place is charged when the match starts, not when the room is made, and public mints fail CLOSED** (section 3.4).
  Otherwise one address with a handful of fresh accounts could accept and never arrive, and spend the day's places. And a D1
  outage would let the object mint without limit. Both were BLOCKERS in the security review (section 11).
- **Anti-cheat changes on the day it opens.** Lockstep sends every client the whole world, so a modified client can see through
  fog. In friend rooms that was acceptable, because you choose who you play. A queue removes that choice. What still holds: a
  modified client cannot forge a win, only void a match (A3); it cannot speed up time or command the other seat. What becomes
  exposed: map-hacks and scripted play, neither of which can be detected without a server sim. For an unrated mode with
  standard kit and no prize, this note judges that acceptable only if the screen says so and a report can lock the
  IDENTITY (not just the account, which can be deleted and re-made) out of the queue. That lock is slice 4, and it is a
  precondition for opening, enforced by the flag's reader rather than by prose (§7 item 5, section 9). The 15 Nov audit counts it as a 5 to 10 point deduction on D6 (section 7).
- **Ten questions for the lead** (section 10). The ones that decide the build are Q1 (members only), Q2 (no wait for GH-205),
  Q3 (how the 30 Nov exemption works on Free) and Q9 (a lock that outlives an account deletion).

---

## 1. What has changed since the PM design (28 Oct)

| Then | Now | Source |
|---|---|---|
| No accounts; the rating keyed on an anonymous UUID | Google sign-in is live; members are on by default on a real host; a member seat comes from the session cookie, never the body | "Accounts A1", "G", "A3" |
| Results recorded only after P0 | A3 records every member match; `agreed` only for matching reports on a hash-window tick with a compared hash, or a room-decided end. A lone report is an inert `agreed = 0` row | `room-core.ts` `recordOf` |
| No room budget | `ROOM_DAY_CAP` 37 a day and 10 per address, one counter (`rooms/all`); a public room bumps the same counter against a lower cap, `ROOM_DAY_PUBLIC_CAP` 30 (there is no separate public count). It fails OPEN on a timeout of 800 ms, a missing database or an error. A place is given back only when the create itself fails | `match/room-budget.ts` (PR 1894, GH-2154) |
| Lead's public cap 12 a day | The shipped public cap is 30. The lead's 28 Oct figure of 12 was written before the measurement; this note keeps 30 and asks (Q4) | GH-687, 28 Oct; PR 1894 |
| One Worker | The relay split is live: `MatchRoom` runs in `roaring-lions-relay`, reached through `roomsOf(env)`; tickets are signed in the game Worker | GH-1397, PR 1550 |
| Plan undecided | Ruling 4: stay on Workers Free; take Paid before public matchmaking is announced (spend stays with the lead) | GH-2060, PR 2131 |
| "Bring your brigade" rooms | Being removed under the premium model: versus is standard kit only | GH-2045 |
| Brigade only in `localStorage` | A member's credits, `earned_total` and `paid` (the best each mission ever paid) are server-held in `brigade_state` when `flags.credits` is open; otherwise the synced campaign body holds them, bounded by `canonicalCampaign` | `0005_credits.sql`, `account/campaign.ts` |
| No computer opponent | Skirmish against the computer on any versus map from the menu, at `/skirmish` (`routes.skirmish()`) | GH-2058 |
| Disconnects | A seat gone 60 s forfeits; the cut seat sees a clock; desyncs report anonymously | GH-2061, PR 2100 |
| Free-text chat only | Quick chat (`QUICK_CHAT_IDS`, preset ids) exists and is "the only chat a future public room would allow"; free chat is off by default in public rooms | `protocol.ts`; chat-safety design §4 |
| 4 fair maps | 8 versus maps; 4 of them cap at 35 minutes (`rujm_sawda`, `wadi_tarfan_l`, `milh_flats_l`, `long_crest`); KDF v Sarim on `tel_marum`, `wadi_tarfan`, `wadi_tarfan_l` | `packages/net/src/config.ts` |
| The ranked rating to be designed | Glicko-2 is written and fenced in `packages/worker/src/ranked/` (`ranked-fence.test.ts`); ranked waits on balance | GH-1399 |
| Lead's 30 Nov ruling | Before strangers play, account holders are exempt from the daily room cap, so guests cannot crowd out friend rooms. **Built in the Q3 shape (GH-2879; Q3 ruled for it): 37 total, members refused by it alone; guests 8 and public 22 within 30 open places** | GH-687 comment, 30 Nov |

---

## 2. Who can queue, and what "similar brigade level" means

### 2.1 Who can queue: members only (recommended, Q1)

A player must be signed in to queue. A guest sees "Sign in to find an opponent", plus "Play the computer" and "Play with a
friend". Four reasons:

1. **Abuse limits need a stable key.** A cooldown or a lock keyed on an anonymous id resets when site data is cleared. A member
   is a Google identity; making many costs effort, and new members are already budgeted per address (`newAccountBudget`).
2. **Reports need someone to act on.** The chat-safety design says a guest cannot be recognised a second time, by design. A
   member's public id can be blocked, reported and locked.
3. **It is what ranked needs.** The ranked design requires an identity (its Q8). A casual queue on the same terms lets ranked add
   a rating to the same object, not a second population.
4. **The 30 Nov ruling is about members.** It protects account holders' friend rooms from unauthenticated creates. A
   members-only queue does not add new unauthenticated creates.

The cost is a smaller pool. Option B (section 8) is the guest-inclusive version, costed.

### 2.2 Brigade level, while the brigade is client-earned

GH-687 asks for "similar brigade level". Since GH-2045, a public room is standard kit, so a player's brigade changes nothing on
the battlefield. Brigade level only predicts how much of the game someone has played.

**What the server can read for a member, cheaply:**

| Signal | Where | Can a member lower it? | Can they raise it? |
|---|---|---|---|
| **Service record**: `Σ paid[m] / LADDER_CREDITS`, cut into bands 0 to 4 (the PM design's §1.1) | `brigade_state.paid` when the member has that row, else the stored campaign's brigade (`queue/eligibility.ts:45-46`, the `COALESCE` in `src`; the band is `bandOf(credits)`, `:84`, read at `:102`) | **Yes, to band 0; as built (GH-2565).** `POST /api/account/reset-free` empties the stored brigade (`account/spend.ts:308`) and, only while `flags.credits` is open, the row's `paid` (`:299-303`: `held` is null when it is closed, `:295`). It costs the member every credit and free coin they hold. With `flags.credits` closed and no row, `PUT /api/account/campaign` stores the brigade as sent (`account/campaign.ts:198`), so a `paid` of `{}` lowers it at no cost. With it open, or with a row, the PUT ignores the sent brigade (`:374`) and does not lower it. With it closed and a row (after a rollback) neither route moves the band, because the row is read first. The full table is `2026-12-16-ledger-fraud-gaps-design.md`, G2d. It only ranks a pair while both have waited under 30 s (`queue/pairing.ts:91`) | Yes, by reporting victories, at most the ladder's total, once per mission |
| **Versus games**: the count of the member's agreed results | `match_seat` (index `match_seat_member`) | No; only a fresh account | Only by playing; two tabs against your own guest seat counts (A3 accepted that risk) |

Neither is verified against the sim. Verifying a mission win would mean replaying its command log on the server, which the
Worker cannot do on Free (10 ms of CPU per request; the Worker does not run the sim). GH-205 would not change that: it makes
BOUGHT items authoritative, and nothing is bought under the premium model.

**Why that is enough for a first cut.** The harmful lie is pretending to be new, so as to play new players. Both signals only
rise, so the only way to look new is a fresh account. A fresh account is a new player as far as any system can tell, until it
plays. So the first cut adds one **fairness limit** that reads what the server saw in versus, not what the client claims:

- **The newcomer pool.** A member with fewer than 5 agreed versus games is a newcomer. In the first 30 s of a search, a newcomer
  is paired with other newcomers first.
- **Leaving it.** A member leaves the pool after 5 public matches that STARTED (counted by the object, from its own record of
  minted rooms that reached tick 0), or after 3 agreed wins (from `match_seat`), whichever comes first. The started count matters:
  a modified client can void every match by disagreeing (a mismatch records nothing), so it never records an agreed game, and a
  pool that counted only agreed rows would keep it a newcomer for ever. With the started count, a smurf plays at most 5 public
  matches in the pool, whatever it voids.
- **Account age.** A member made less than 24 hours ago cannot queue (`member.created_at`; Q10). It costs a fresh account a day,
  which is what makes the per-address account budget mean something here.
- **Brigade band.** Among feasible pairs in the first 30 s, the closer band wins a tie. After 30 s the band is ignored, and after
  60 s so is the newcomer pool.

**Answer to "does the first cut need GH-205?" No (Q2).** The first cut pairs on signals the server holds, uses them only as a soft
preference, and puts nothing of value on the result. The 15 Nov audit wrote "do not open before GH-205" for the D6 anti-cheat
deduction. That deduction is about map-hacks and forged results (section 7), which GH-205 does not address either. Waiving that
line is the lead's call.

---

## 3. The shape: Worker, relay, and why a Durable Object

### 3.1 The shape (the ranked design's §3.2, for the casual queue)

```
browser ──WS /api/queue/ws──▶ game Worker: Origin rule, QUEUE_LIMIT, session cookie (member REQUIRED), flags.casual
                                │   eligibility: one ACCOUNTS read (band, agreed games, agreed wins)
                                │   forwards, in a request built from FRESH headers: member id, netKey, band, newcomer, seat info
                                ▼
                           Matchmaker DO "mm:casual"   (game Worker; hibernating sockets; entries in socket attachments)
                                │ pair → found (15 s) → both accept → draw map and sides → mint
                                │ room budget (D1 rate_day) → roomsOf(env).get(code).fetch('https://room/create-public')
                                ▼
                           MatchRoom (relay Worker): public: true, kit 'matched', both seats pre-assigned to members
browser ◀── matched{code, seat, ticket} ── queue socket closed ── room socket opened (today's path, net/handoff.ts)
```

- **In the game Worker, not the relay.** The ranked design's §3.1 reasoning stands: the room is minted through `roomsOf(env)`, so
  the `ROOMS_NEW` rollback moves public rooms with friend rooms. Tickets stay signed where they are signed today. The relay's
  "two exports only" closure does not grow. The price is that every deploy of the game Worker drops every queue socket. The ranked
  design's requeue token (an HMAC under `TICKET_SECRET` over the member id, the enqueue time and a nonce, valid 10 minutes)
  restores the waited time. An offer in flight at a deploy is lost, and nobody is penalised for it.
- **What the game Worker forwards to the object** travels in a request built from fresh headers, never `new Request(url, req)`
  over the client's request (the pattern `routes.ts` uses for the room socket copies every client header). So no value a client
  sets can arrive as the member, the band or the address hash. `netKey` is the day's keyed hash of the address, reduced to its
  /64 for IPv6 as `ipBudgetAddress` already does. Because the key changes at 00:00 UTC, the entry also carries the same address's key for the day before (`netPrev`, held in the entry while it waits, never stored), and two entries are one address when either's key equals the other's: a pair from one address either side of midnight is refused too (GH-2234). The member's `SeatMemberInfo` (public id, display name, record flag) is read
  ONCE, at the upgrade, and kept in the entry, so a mint reads no member data (§3.3). No continent is forwarded: casual pairing
  does not use it.
- **The seat ticket.** Its `player` (readable base64 JSON, and the room's seat identity) is a fresh random value per match,
  never the member id. The member reaches the room only in the internal create request, as A3's `routes.ts` does today.
- **The requeue token** is MACed under a key derived from `TICKET_SECRET` with its own prefix (not the ticket's `ticket:`), and
  each nonce is spent once.
  **A waiting token too (GH-2234 6c).** A player who was only WAITING when a deploy dropped the socket has no `matched`, so no token:
  the object therefore hands every waiting entry its own token in `queued` (`requeue`), a second kind under its own MAC prefix
  (`queue-requeue-wait:`) with the offer field fixed to 32 zeros. The two kinds cannot stand in for each other: a waiting token's MAC does
  not verify as a matched one (its offer field is part of what a matched MAC covers, and `verifyRequeue` refuses the marker) and a matched
  token does not verify as a waiting one. The queue's name (`mm:casual`) is in the waiting MAC's prefix, so it would not verify in a
  future `mm:ranked`. A waiting token restores the enqueue time for the member it was issued to, within 10 minutes, and only when
  (a) the object keeps no room for that member (a match since issue would keep its row past the token's life) and (b) the member's
  row was not written at or after the token was issued (a decline, a lapse, a started match or a dodge at found sets it to then), so a decliner or a lapser
  does not get the wait back. **A waiting token spends no nonce**: a replay only returns the same enqueue time, which the chain of
  tokens already allows, and a spend would be a row a join (one socket re-sending `join` with each fresh token would write one row a
  message). No row, alarm or D1 statement is added; it is signed at the join. A matched token's nonce is spent after the join's last
  await, so a join refused meanwhile does not burn it. **Two limits, stated:** the token cannot tell a deploy from a voluntary `leave`,
  so a player who leaves while only WAITING keeps the wait for up to 10 minutes if they rejoin with it (one who goes while holding an
  open offer does not: GH-2668 writes the member's `at` then (with no cooldown for a first dodge, GH-2763), which voids the token; so a deploy that drops a socket
  holding an offer costs that wait too, if the close reaches the object, which is unverified); and the client must not present a waiting token
  after `closed{idle}` (the ceiling ended that search, and the token would restore its age).
- **One object, `mm:casual`.** Ranked later gets `mm:ranked`, the same class: one migration tag (`mm-v1`,
  `new_sqlite_classes: ["Matchmaker"]`), one binding (`QUEUE`). Both are the lead's production steps.
- **What the client sends** in `join`, rebuilt field by field: `build`, `sides` (a non-empty subset of KDF and Sarim), `maps` (a
  non-empty subset of the casual pool, §5.2) and the requeue token if it has one. **No callsign**: a member shows their display
  name, as A3 does. No id travels from the client; the member comes from the cookie.
- **Messages to the client:** the ranked design's set (`queued`, `band`, `found`, `matched`, `requeued`, `closed`), with reasons
  `cap`, `switch`, `full`, `build`, `cooldown`, `daily`, `busy`, `signin`, `new`, `locked`, `idle`.
- **`create-public` cannot be reached from the internet.** `handleMatch`'s path rule forwards only fixed actions, and the relay
  has no routes of its own; a test pins that a public request for the internal path is refused.
- **Eviction and deploys.** The object holds nothing in memory it cannot lose: entries are in socket attachments, counts and
  cooldowns in its SQLite. An evicted object wakes on the next socket event or alarm.

### 3.2 Why not D1

A D1 queue has no process to pair players and no way to push a match to a waiting browser. It would need polling, and pairing
would run inside each poll. Both are paid for in requests:

| Players waiting at once | A poll every 3 s: Worker requests a day | Against Free's 100,000 | D1 rows read a day (2 a poll) |
|---|---|---|---|
| 10 | 288,000 | **2.9 times** | 576,000 |
| 100 | 2,880,000 | 28.8 times | 5,760,000 (over Free's 5 million) |
| 1,000 | 28,800,000 | 288 times | 57,600,000 |

It would also write a row on every join, leave and pairing, and two pollers could take the same opponent unless every pairing ran
as a guarded batch. The object pairs in one place, pushes the result, and hibernates between events. **The queue lives in the
object; D1 keeps only what it holds today**: the room count (`rate_day`), the records (A3), and the reads in §3.3.

### 3.3 The D1 budget: 50 queries an invocation

This repository counts every statement, including each one in a batch, against 50 per invocation (D1's Free limit, and the house
rule of `cron-budget.test.ts` and `claim-budget.test.ts`).

| Invocation | D1 statements | Notes |
|---|---|---|
| `GET /api/queue/ws` (game Worker) | **at most 7**: the session (1, plus 2 for the sliding refresh when due), `flags.casual` (1, cached 60 s in the isolate), the member's identity rows (1: `provider` and `subject`, to compute the lock key, §7 item 3), eligibility (1: band, agreed wins, account age, the queue lock, tester status and today's public count, in one query over `member`, `brigade_state` or `campaign_state`, `queue_lock`, `queue_tester`, `match_seat` and `rate_day`), `SeatMemberInfo` (1) | refused before any statement when Origin or `QUEUE_LIMIT` fails; **fails CLOSED** (an error or a timeout refuses the join) |
| A message on the queue socket (object) | 0 | entries and cooldowns live in the object |
| The pairing alarm (object) | **at most 34**: `flags.casual` re-read (1), then for each mint the lock, deletion and tester re-check for both members (1: `queue_lock` by the two entries' lock keys, `member` by their ids and, while the switch reads `'testers'`, `queue_tester` by their ids, in one query), the `rooms/all` bump (1), and a give-back of that place when the mint fails (1): 2 a mint, 3 when it fails (slice 1 as built), **at most 8 mints a wake**, so at most 1 + 8 x 3 = 25 with every mint failing on a 400 (one create a mint) and 17 when all succeed. **One wake is also bounded (GH-2234 N3): at most 45 outside calls (D1 statements and relay requests, under Free's 50 subrequests) and 45 s.** A mint starts only if its worst case fits (8 calls, 20 s); a 503 on every attempt is five creates a mint, so a wake stops at 5 mints (1 + 5 x 3 = 16 statements) and the rest wait for the next alarm, set at once. The post-mint checks follow the same allowance (`matchmaker.test.ts`, "a wake in which EVERY create-public fails" and "GH-2234 N3"). **As built (GH-2892):** a check that finds a room over without starting spends one more statement (its refund), so a check starts only when its poll and its refund both fit (`calls + 2 <= 45`); measured in `queue/public-limits.test.ts`: 8 mints and 8 refunds in one wake is 25 statements, and every create failing is 31 statements and exactly 45 outside calls (6 checks fit, the rest wait) | a ninth feasible pair waits for the next alarm, set at once; 8 mints is also 8 of Free's 50 subrequests; the object's own count is checked first (§3.4) |
| The room's end (relay) | A3's record, unchanged (`RECORD_ROWS` 4 plus its reads), plus a refund of 2 statements when a public room ends before tick 0 (**as built, GH-2892: 1 statement**, the `rate_day` give-back, in the object's check; the object's own daily count is its `offer` rows, which cost no row, so it has nothing to give back) | already budget-tested; the refund is new (§3.4) |
| A no-show, a face-off leave, or a public room's start or end (object asks the room, §3.5) | 0 | one `/state` subrequest about 45 s after each mint (one retry if unreachable), and one when a `busy` member joins; no binding in the relay |

**The object's own SQLite** holds the cooldown ladder (as built, GH-2723: one rung on the member's row, not a row per penalty), when each member last dodged an offer at `found` (GH-2763: `dodged_at`, on the same row), each member's public matches today
(4 rows a pairing; **as built, GH-2892: none of their own, and per MEMBER only**: the count is the `offer` rows' `day` column with their member hashes, kept for the UTC day and swept after it, and a refunded room drops out of it by its `outcome`; the per-`netKey` count is dropped from this slice by the lead's ruling of 21 Dec 2026, and no stored row carries an address key), the started-match count for the newcomer pool, `busy` (a member in a live public room), the requeue nonces it
has spent, and the daily public count. Rows are keyed by an HMAC of the member id under a key derived from `TICKET_SECRET`, never
the raw id, and the object's daily alarm deletes what has expired: nonces after 10 minutes, cooldowns after an hour without a new
one, daily counts after the UTC day, `busy` after 35 minutes. The started count is the only row kept longer: it stops at 5 and is
KEPT there, swept after 180 days without a match (slice 1 as built: a deleted row would read 0, and a member who voided every
match would be a newcomer again, against §2.2). An account deletion therefore leaves the day's hashed counts and at most one
started-count row (an HMAC and a number, which nothing links back to a deleted member), for at most 180 days; the slice 4
`/privacy` paragraph says so. Entries never touch storage: they live in socket
attachments (at most 2 KiB each). PR 1894's model pins at most 2 rows and 1 alarm a pairing for the entry side, with the "lazy
alarm" rule: a pending alarm that is no later than the wanted moment is left alone.

The post-mint check adds rows: about 2.35 a pairing for a room that never began and 4.35 for one that started (400 queuers, the alarm rows included), above PR 1894's 2, which still binds the queue up to the mint. The lead ruled on 15 Dec: at most 5 rows a pairing for a room that started, asserted by `queue-budget.test.ts` at 10, 100 and 400 queuers (measured 4.80, 4.36 and 4.35).

### 3.4 Charging a public place: on start, and failing closed

Two BLOCKERS from the security review (section 11) change how the cap is charged.

- **A place is held at the mint and charged at the start.** The object counts a held place in its own SQLite before it mints.
  The object learns from the room's `/state` (§3.5) when the room reached tick 0 (both seats said `hello`), and only then is the place final. A room that
  ends `expired`, or with a no-show or a face-off leave before tick 0, gives its place back to the object's count and to
  `rate_day` (2 statements). Without this, a member who accepts and never arrives spends a place each time. With 5 fresh accounts
  on one address (`NEW_PER_IP` is 5) and the cooldown ladder running in parallel, that would empty the day in about half an hour.
- **Per address as well as per member.** At most 6 public matches a day per `netKey` (the /64 for IPv6), not only per member.
  **Not built in GH-2892** (the lead's ruling, 21 Dec 2026): slice 2 counts per member only, and no stored row may pair an address key with a member hash; the per-address limit is a later slice.
  **Built in GH-2910** (the lead's ruling of 21 Dec 2026, the fold-in): the per-address count lives in D1's `rate_day` (scope `queue-ip`, the day's keyed hash of the address, alone), bumped IN the public charge's statement, so it costs no statement, no object row and no mint a wake. It counts matches made, not started: a never-started room gives back its place but not its address counts.
- **Public mints fail CLOSED.** `admitRoom` admits a room when the count times out, the database is missing or it throws. That is
  right for a friend room a person asks for behind `ROOM_LIMIT`. It is wrong for an object that mints for a queue of up to 500:
  the moment D1 is over its Free write quota is the moment the bumps throw. So the object's own daily count is the hard ceiling,
  checked before D1, and a D1 failure on a public mint refuses the mint and requeues both players. The upgrade's eligibility read
  fails closed too.
- **The mint is idempotent.** Each offer carries an `offerId`; a retry after a lost answer re-sends the same code and offer, and a
  409 naming the same offer is success. Two rooms for one offer, and two places spent, cannot happen.
- **`busy` expires.** It is cleared by the room's end callback, and also expires 35 minutes after the mint (the 25-minute cap plus
  margin), so a callback lost to a deploy cannot strand a member.

### 3.5 Amendment (slice 1, 15 Dec): the object asks the room; the room never calls the object

The first draft had the relay tell the object a public room's `started`, `noshow` and `ended` (a cross-script binding to
`QUEUE` in the relay's wrangler file). The relay's binding fence (`relay-config.test.ts`) pins the relay's reads to
`ACCOUNTS`, `DB` and `TICKET_SECRET`, and that fence stays as it is. So the direction is reversed (the factory manager's
ruling, 15 Dec):

- **The object polls.** About 45 s after each mint (`PUBLIC_NO_SHOW_MS` + `PUBLIC_FACEOFF_MS` + 5 s) it asks the room's
  internal `GET /state` through `roomsOf(env)`. A public room answers `public: { offerId, started, over, missing, left }`; a
  friend room's answer is unchanged. `started` credits both members' started count (§2.2). `over` without `started` clears
  `busy` for both, and the seats in `missing` (a no-show) or `left` (a face-off leave) take the decline cooldown; the member
  who stayed takes none.
- **And lazily.** A member still `busy` who joins makes the object ask the room once: `over` (or no such room) clears `busy`
  and admits; a live room answers `closed{busy}`.
- **The row is written when `matched` is sent, not before the room (GH-2234 N1).** The `offer` row is `busy` AND the check's due
  moment, so it is written in the same synchronous step that tells both seats, after the room is made and both requeue tokens are
  signed. During the mint itself both members are `busy` in the object's memory (a second socket meets `closed{busy}`). A restart
  mid-mint (a deploy) therefore leaves no row: an offer whose `matched` never went out cannot penalise a seat that was never told,
  and holds nobody `busy`. The room it may have made expires by itself. This costs no row: the one write moved, and the
  collision's `setCode` and the failure paths' delete are gone.
  **The eviction gap, stated:** before this, the row was written before the room, and the in-memory `minting` mark (which made a
  `busy` rejoin answer `busy`) was lost with the object. A rejoin after a restart then asked the room: a room not yet made read as
  "gone, so over" and admitted early, and a room made but never announced read as live and held both members `busy` for the whole 35
  minutes, though nobody had been told. Now a member of a mint the object died in is free at once (no row), and while the mint lives
  both are `busy` in memory.
- **It fails closed, and never strands anyone.** An unreachable room at the 45 s check gives no credit and no penalty, and
  is retried once at the next wake. At a `busy` rejoin it refuses `closed{busy}`. `busy` still expires 35 minutes after the
  mint (§3.4), so no member is held longer than that whatever the room answers.
- **Cost.** At most two `/state` subrequests a mint and one a `busy` rejoin: at the 37-room day, under 120 DO requests. It
  drops one production step (the relay's cross-script binding) and adds no D1 statement.

---

## 4. Cost on the ruled option (Workers Free)

**Assumptions, each stated once.**
- A mean wait W of 60 s. By Little's law, C players waiting at once means C players join a minute, and C/2 matches start a minute.
  W shortens as the pool grows, so the 100 and 1,000 rows overstate the queue's own cost and understate how fast it fills.
- A queue entry costs 1 Worker request, about 1.7 DO requests (the upgrade, about 4 messages at 20 to 1, half a pairing alarm),
  the PR 1894 model's rows (2.00, 1.18 and 1.02 a pairing at 10, 100 and 1,000), about 0.0125 GB-s (5 events of up to 20 ms at
  128 MB), and 3 D1 statements.
- A match costs what the relay note measured for a 20-minute heavy match: 1,506 DO rows (2,660 at the design bound), 719 DO
  requests, 150 GB-s.

**The queue alone.**

| Waiting at once | Joins a day | Worker requests | DO requests | DO rows | GB-s | D1 rows read | Hours of Free a day |
|---|---|---|---|---|---|---|---|
| **10** | 14,400 | 14,400 | 24,480 | 14,400 | 180 | 43,200 | **all day** (the largest share is 24% of DO requests) |
| **100** | 144,000 | 144,000 | 244,800 | 84,960 | 1,800 | 432,000 | **9.8 h** (DO requests bind) |
| **1,000** | 1,440,000 | 1,440,000 | 2,448,000 | 734,400 | 18,000 | 4,320,000 | **1.0 h** (DO requests bind) |

**The matches it would make, against the shipped public cap of 30** (under Q3's 22, each time below is about three quarters).

| Waiting at once | Matches a minute | Live rooms at once | Time to spend 30 public places | Uncapped, on Workers Paid, a month |
|---|---|---|---|---|
| 10 | 5 | 100 | **6 minutes** | about $704 |
| 100 | 50 | 1,000 | **36 seconds** | about $7,490 |
| 1,000 | 500 | 10,000 | **under 4 seconds** | about $75,350 |

**What this means.**
- **On Free the queue is a trial, not a service.** It is cheap to run. Thirty public matches a day is roughly one busy evening
  hour for a small pool and minutes for a large one. When the places are spent, every `join` gets `closed{cap, until}`. The client
  does not retry before `until`, and the screen offers the computer and a friend room (§5.4).
- **After the cap, refusals must stay cheap.** The eligibility query reads the day's public count, the queue lock and the account
  age, so `cap`, `switch`, `signin`, `new` and `locked` are refused in the game Worker: one Worker request and a few D1 reads, no
  DO request. `daily`, `cooldown`, `busy` and `full` live in the object and cost one DO request each. At `QUEUE_LIMIT`'s 6 a
  minute that is at most 8,640 DO requests a day from one address that ignores `until`, about 9% of Free's allowance; the
  existing `WS_LIMIT` already exposes more.
- **Paid does not remove the need for a cap.** The uncapped column is what the throughput would cost. The relay note's spend
  ceiling, 300 matches a day (250 public), is **$17.70 a month at the cap**. That is the number the lead sets when taking Paid
  (ruling 4, option B), and the queue's `closed{cap}` path is unchanged.
- **Large maps stay out on Free.** A 35-minute cap match costs about 1.4 times the rows of a 25-minute one; §5.2's casual pool is
  the four 25-minute maps.

---

## 5. The player's path

### 5.1 Entry, route and screens

- **Entry:** a third choice on `/versus`, "Find an opponent", beside "Host" and "Join". The main menu is unchanged.
- **Route:** `/versus/public`, spelled only in `shell/links.ts` (`routes.versusPublic()`), registered before `/versus/:code`. The
  code alphabet has no `I`, so `PUBLIC` can never be a room code (the PM design's §4).
- **Four states of one `showVersusPublic`**, as in the PM design's §4: Set up, Searching, Found, Closed. Changes since then:
  - **Set up** says that the opponent will see the member's display name and public id, and their record if "Show my record" is
    on, and shows the display name (no callsign field), side ticks with their reach ("Sarim plays on two maps"), map
    ticks with `mapCard` pictures, and one notice: "Public match: standard kit, a stranger, quick chat only. Fog hides the enemy
    on your screen; a modified game could show it."
  - **Signed out** replaces Set up with "Sign in to find an opponent" (to `/profile`), "Play the computer" (`/skirmish`) and
    "Play with a friend" (`/versus`).
- **i18n, disposer and storage rules** are the PM design's §4, unchanged: every string goes through `t()` under
  `versus.public.*`. The screen owns its socket and intervals, and its disposer sends `leave` and closes them. A late `matched`
  consults `disposed`. The only new key is `lions.versus.public.prefs`, and every access is guarded.

### 5.2 Map, sides and rules

- **The casual pool on Free:** `beit_sahwan_outskirts`, `tel_marum`, `wadi_tarfan`, `milh_flats` (the 25-minute maps). The large
  maps join on Paid (Q6).
- **Sides:** the player ticks KDF, Sarim or both. The queue never seats a player on a side they did not tick. KDF v Sarim only on
  `FACTION_MATCHUP_MAPS` within the pool (`tel_marum`, `wadi_tarfan`), never Sarim v Sarim. The pair and map are drawn together
  among the feasible triples, and seats are drawn at random. Both `matchupAllowed` and `versusMapAllowed` are checked at the
  object and again at the room's create (the PM design's §2.4 and §2.5).
- **The map is shown at the face-off,** after both accept, as the ranked design does, so a player cannot dodge a map by declining.
- **Room rules:** standard kit, `pace: realtime`, formations as `formationsOpenIn` says for the room kind, quick chat only (no
  free text), one pause of 60 s a seat (Q5). A public room refuses `/join`, `kit: 'brigade'` and a seat of kind `bot`. `/advisor` mints
  its ticket without asking the room (`routes.ts`), so the refusal is made at the room, on the advisor's `hello`, in both scopes:
  a public room accepts no advisor.

### 5.3 Timeouts

| Moment | Limit | What happens |
|---|---|---|
| Searching, band stages | 0 / 15 / 30 / 60 s | newcomer pool and band preference end at 30 s and 60 s (§2.2); the screen says "Looking for a close match", "Widening the search", "Any opponent" |
| Searching, offer of the computer | 90 s | a "Play the computer instead" button appears; the search continues until it is pressed |
| Searching, ceiling | 10 minutes | `closed{idle}`; "Search again" keeps nothing. An idle tab cannot hold a place for hours |
| Found, accept window | 15 s | a lapse while connected is a decline (§6) |
| Face-off | 10 s, then the match | the lobby is read-only; no Ready step |
| No-show at the face-off | 30 s without a `hello` | the room ends `expired`. The object's check of the room's `/state` (§3.5) names the seat that never came, and that member takes a decline. The member who came is shown "Your opponent did not arrive" and requeued with their wait kept, through the requeue token |
| A cut in the match | 60 s | B5 unchanged: a reconnect, or a forfeit with a clear result |

### 5.4 Cancelling, and the fallback to the computer

- **Cancel while searching** costs nothing: `leave`, the socket closes, and the entry is gone. Closing the tab is the same.
- **Decline, a lapsed accept, leaving at the face-off, or a second leave at `found` within the hour** costs a cooldown (§6). Leaving a started match is a loss, as A3
  records it today.
- **"Play the computer"** is offered: on Set up for a guest; at 90 s of searching; on every `closed` reason except `build` (which
  offers "Reload to update"); and when `/api/queue/ws` cannot be reached. It opens `/skirmish` with the player's ticked side and
  one of their ticked maps preselected. That needs a small extension of `routes.skirmish` with optional `map` and `side`, spelled in
  `links.ts`. The search is left when the route changes; nobody queues during a skirmish, because the disposer contract owns the
  socket.

---

## 6. Abuse limits

Each limit sits where it is cheapest to apply. Values are starting values; the lead changes the `vars` without code.

| Limit | Where | Value |
|---|---|---|
| `QUEUE_LIMIT`, a new rate-limit namespace (1009, the next free id), per address, on the upgrade | game Worker, before any D1 statement | 6 a minute |
| `flags.casual` switch on ACCOUNTS: closed unless `'testers'` or `'open'`; `'open'` is read as `'testers'` until slice 4 ships (§7 item 5) | game Worker, cached 60 s; re-read every wake | `closed{switch}`; rooms already made finish |
| Tester allow-list, `queue_tester` on ACCOUNTS, while the switch reads `'testers'` | game Worker, in the eligibility query; re-checked at each mint | a member not on it gets `closed{switch}`, the same answer as a closed queue |
| Public places a day | `rate_day` `rooms/open` (Q3) | 30 |
| Public matches per member a day | object | 6, so one person cannot take the day's places; `closed{daily}` |
| Joins per member a day | object | 60 |
| One live entry per member; a second `join` replaces the first | object | 1 |
| A member already in a live public room cannot queue | object (from the mint until the room's end) | `closed{busy}` |
| Queue size | object | 500, then `closed{full}` |
| Messages per socket | object | a burst of 8, then 1 a second; 4,096 bytes a message; and the lifetime cap below |
| Two entries from one address are never paired | object (`netKey`, the day's keyed hash; never stored) | stops a member farming W-L with a second account on the same line. LAN friends use a friend room |
| No immediate rematch with the same member, unless nobody else has been feasible for 60 s | object | |
| Decline, lapse, no-show, face-off leave | object | cooldown 1, 2, 4, 8, then 15 minutes, and 15 thereafter; forgiven after an hour without one (GH-2723: the rung is a column of the member's row in the object's own SQLite, and an hour is counted from the last penalty; a free dodge neither climbs nor forgives, and a penalised one (GH-2763, the row below) climbs as a decline does; a corrupt rung fails closed to rung 1); `closed{cooldown, until, ms}`, where `ms` is the cooldown left when it was sent. A join reads the cooldown before its awaits AND again after them (GH-2703), so another tab's decline or lapse that lands while a join is in flight refuses it too: no row is written, no token is spent, and no other tab is touched. The client holds a search back on its own clock for `ms` from receipt, capped at `HELD_MAX_MS` (`ui/versus-public.ts`, the ladder's top rung, 15 minutes), so a clock running behind or ahead of the server's neither cuts a rung short nor holds a short one long (GH-2691, GH-2714, GH-2723); with no `ms` (a cap, a daily limit, a lock, or an older server) it holds `until` for at most `HELD_FALLBACK_MS`, 60 s, as before |
| Leaving at `found` before the deadline: closing the socket, `leave`, a socket error, a socket over its message budget (rate or count) or sending an oversize or junk message, or a second socket's join replacing the offered entry | the FIRST is not penalised: no cooldown; a second within an hour of the member's previous one takes the decline cooldown, the ladder's next rung (GH-2763, the lead's ruling of 19 Dec): the member's `dodged_at` (a column of its row in the object's own SQLite, no D1) is set to then by every dodge, free or not, and the cooldown rides in the same one write; a door with a live socket is told it (`closed{cooldown, until, ms}`: a `leave`, a socket over its budget or sending junk, and a second socket's join, whose replaced entry is told too), a close or an error is refused it at the next join; a corrupt `dodged_at` fails closed (it reads as a dodge just then). The window is no longer than the row's keep (both an hour), so the sweep never forgives a dodge inside it. The cost the ruling accepts: two dropped connections at `found` inside an hour cost a minute (the ladder's first rung) like any second dodge, and when both seats drop together only the seat whose close the object handles first is charged (its partner then holds no offer to dodge). No dodge gets a wait back (GH-2668): the member's `at` is set to then, so no requeue token issued before (waiting or matched) restores the wait, and a second socket's join that replaces the offered entry starts at now | `found` names no opponent and no map, so a leave there dodges nothing, and one free leave an hour is kept for a real mistake (a closed tab, a dropped connection); but a free dodge each time let one member hold and drop 20 offers in a row, each costing its partner an offer and the object a row (the Opus read of PR 2700), so a repeat pays as a decline does. The decline cooldown binds a `decline`, a lapse while connected, a no-show and a face-off leave. Two exceptions (GH-2713): any of those doors AFTER the deadline is the lapse, even before a settle has run (the seat that did not accept takes the cooldown and is told it, `closed{cooldown, until}`, one that accepted keeps its wait, and a second socket's join is refused with the cooldown), except while a room is being minted for the member: both seats accepted, so a close then stays a dodge, with no wait back; and when no other entry holds the offer (the partner dropped with no close callback) there is nothing to dodge, so the wait is kept |
| A void | not penalised | a void cannot be pinned on one seat (either can cause it), so voids are counted per member for review, never auto-punished |
| A report from a public match | the chat-safety design's report path (`category: "report"`), keyed on the member's public id; built in slice 4 | the lead or an admin can lock an IDENTITY out of the queue (§7, slice 4) |
| Lock or deletion during a wait | re-checked at each mint (§3.3) | a locked member's entry is closed `closed{locked}` at the next wake |
| Messages per entry, over its whole life | object | 40 (the protocol needs about 4); then the socket is closed |
| Public matches per address a day | D1 `rate_day` `queue-ip` (`netKey`), in the public charge (GH-2910) | 6, matches made, not started |
| Account age | game Worker | 24 hours (`closed{new}`) |

**Not stored:** no address (only the daily keyed hash, in the entry for the wait and in the object's daily count), no continent,
nothing in a URL. `/privacy` gains a paragraph for the queue: the hashed address and daily counts (kept a day), cooldowns (an
hour), and the identity lock (§7, its term). That text is part of slice 4.
Public docs name limits and policies, never a method for defeating them (the PM design's §3.3).

---

## 7. Anti-cheat, once rooms stop being friend-code only

**What lockstep guarantees, and still holds with strangers:**
- **No forged win.** A result counts only when both seats agree on a hash-window tick with a compared hash pair, or the room
  decides it (A3). A modified client can void a match by disagreeing, never win it by lying. Voids are counted per member
  for review; they are not auto-penalised, because the honest seat of a voided match cannot be told from the other.
- **No speed-hack and no puppeting.** The room stamps the ticks; a client cannot run time faster. A command for the other seat's
  units is dropped by every client's identical ownership check (`validateCommand` in `@lions/net`), not by the relay; a client
  that skips the check only desyncs itself into a void.
- **No unfair kit.** Standard kit only; the room refuses `brigade`.

**What becomes exposed on the day the queue opens:**
- **Map-hacks.** Every client holds the whole world; fog is drawn on the client (network design §1). A modified client sees
  everything. Only a server-side sim with per-seat visibility prevents it, and the Worker cannot run one on Free.
- **Scripted play.** A client can be driven by a program. The declared-bot label (A3) is honour-based, and a public room refuses
  a seat that declares itself a bot, but an undeclared script looks like a fast human.
- **Neither is detectable from the relay.** The relay sees commands and hashes only.

**What the first cut does about it, honestly:**
1. **Says so on Set up** (§5.1): a stranger's game could show them your units.
2. **Keeps the stakes at zero.** Unrated, no coins (versus pays 0 under A3), standard kit, no leaderboard. A cheater wins a W-L
   line on their own profile and nothing else.
3. **Makes cheating cost an identity, not just an account.** Members only, a 24-hour account age, reports keyed on the public id
   (slice 4), and a queue lock keyed on the IDENTITY, kept through an account deletion for the lock's term. Without that,
   deleting the account and signing in again with the same Google account makes a new member with no lock and a fresh newcomer
   status. Keeping a key through deletion is a privacy trade-off, and it is the lead's (Q9). Making many Google accounts is
   still possible; the per-address account budget and the account age slow it.

   **The lock key is new; the tombstones cannot carry it.** A deletion tombstone is `tomb:` + `id_hash`, and `id_hash` is
   `sha256(public_id)` (`account/member.ts`, `account/delete.ts`). A re-sign-in makes a new member with a new public id, so
   nothing keyed like a tombstone survives it. The lock is keyed instead on

   `lock_key = HMAC-SHA256(QUEUE_LOCK_PEPPER, "qlock:" + provider + ":" + subject)`, truncated to 16 bytes, base64url

   where `provider` and `subject` are the `member_identity` row's (for Google, the OIDC `sub`). It is the construction
   `match/pid.ts` already uses for the rating's `pid`, under its own secret:
   - **Keyed, not a bare `sha256(subject)`.** A bare hash of a Google subject is a stable pseudonym anyone holding the subject
     can recompute and match, so a copy of the lock table would say which Google accounts were locked. Under a secret the
     server alone holds, the table names no one without the secret.
   - **Its own secret.** `QUEUE_LOCK_PEPPER` is apart from `RATING_PEPPER` and `TICKET_SECRET`, so a leak of one does not link
     the lock table to ratings or tickets. Rotating it drops every lock at once, which is the stated recovery. Setting it is the
     lead's (no secret is made by this design).
   - **Prefixed with `provider`.** The same subject string under another provider (a Steam id, a passkey credential) is another
     identity.
   - **Where it lives.** A `queue_lock` row in `ACCOUNTS` (`lock_key`, `until`, the journal row that made it), with no column
     that references `member`. A deletion deletes the member and leaves the lock until `until`, and the daily cron drops an
     expired lock. The game Worker computes the key from the member's identity rows at the upgrade (one HMAC, one read) and
     hands it to the object with the entry, so the mint's re-check is one query; the object holds it in memory only, never in
     its SQLite, and drops it when the entry closes. A member with two identities (Google and a passkey) gets a key for each,
     and a lock on either refuses the join.
4. **Leaves room for later.** Statistical review of agreed results (for example a member's win rate against newcomers) belongs
   to ranked, which needs it more. It would read `match_seat`; nothing here blocks it.
5. **Opens in two steps, and the code holds the order (the lead's ruling "A + B", 14 Dec).** Until slice 4 (reports and the
   identity lock) has shipped, strangers who cannot be reported or locked out never meet in the queue.

   **A. "Open to all members" does not exist before slice 4.** `flags.casual` has three readings, decided by one function,
   `casualMode(value, env)`: absent or any other value is `closed`; `'testers'` admits the allow-list below; `'open'` admits
   every eligible member. Slices 1 to 3 ship a `casualMode` that has no `open` result: `'open'` reads as `'testers'`, so a
   hand-written D1 row cannot open the queue to everyone. Slice 4 adds the `open` result in the same pull request as the
   report path and the lock read, and only there. Once it has, `'open'` is honoured only while `QUEUE_LOCK_PEPPER` is bound;
   without the secret no lock key can be computed and the lock read cannot run, so `'open'` again reads as `'testers'`
   (a `console.error` once an isolate names the cause), never as open. The `/stats` switch control offers "open to all
   members" only when `casualMode` would honour it, and refuses the write otherwise. Each step falls to the NARROWER
   audience, never the wider one.

   **B. Before that, a tester allow-list.** It is a table in `ACCOUNTS`:

   `queue_tester (member_id TEXT PRIMARY KEY REFERENCES member (id) ON DELETE CASCADE, added_at INTEGER NOT NULL, added_by TEXT REFERENCES member (id) ON DELETE SET NULL)`

   - **Who edits it.** The lead or an admin, from the member's card on `/stats/members` ("Queue tester: add / remove"), behind
     the same three gates as a coin correction: the `/stats` password, a game session whose member is in `admin_member`, and
     `flags.admin` = `'open'`. Each add and remove is journalled in `admin_action` with a new action `tester` (its `CHECK`
     widens by a table rebuild, as migration 0004 rebuilt `coin_journal`; slice 4's lock adds `lock` the same way).
   - **Never a client value.** No `join` field, header, cookie, query parameter or stored setting says who is a tester. The
     game Worker reads it by the member id it took from the session cookie.
   - **Checked server-side in the same read** as members-only and the account age: the eligibility query gains
     `EXISTS (SELECT 1 FROM queue_tester WHERE member_id = ?1)`, so the upgrade stays at 7 statements (§3.3). Members-only is
     the cookie, which comes first; a guest never reaches the query.
   - **It narrows, it never waives.** A tester still passes the account age, the caps, the cooldowns, the daily limits and,
     once slice 4 ships, the lock. A non-tester under `'testers'` gets `closed{switch}`, the same answer as a closed queue, so
     the reply does not say a list exists or who is on it.
   - **Reason order.** The switch, the tester clause included, is decided first: a non-tester gets `closed{switch}` even when
     the day's places are spent, the account is new or the member is locked, so no later reason (`cap`, `new`, `locked`,
     `cooldown`, `daily`) tells a non-tester anything about the queue. The eligibility query returns every fact in its one
     row; the Worker applies them in that fixed order.
   - **During a wait.** The mint's re-check reads `queue_tester` for both members in its one query while the switch reads
     `'testers'`, so a tester removed while waiting is closed `closed{switch}` at the next wake.
   - **After slice 4 ships.** When the lead sets `'open'`, the list is no longer read and gates no one, but it is KEPT:
     setting `'testers'` again narrows the queue to it without a deploy, a step between open and closed for an incident. A
     row is deleted with its member's account (the `CASCADE`), unlike the lock, and lists in the member's account export as
     tester status and `added_at`. `added_by` is NOT exported: it is another member's id, and the export of admin changes
     already says "admin" and never the admin's id (D9.6, D14.4, pinned in `admin/migration.test.ts`); the tester row follows
     that rule. The `admin_action` journal keeps who added whom for the lead. A
     later pull request may drop the table once the lead says the list is spent; nothing in ranked needs it.

**The audit's view.** The 15 Nov audit waived the anti-cheat deduction on D6 only because rooms were friend-code only, and puts
the cost of opening at 5 to 10 points. This design does not avoid that deduction, and it should not claim to.

---

## 8. Options, costed

Each option is costed on Free (ruling 4) and, for comparison only, on Paid at the relay note's spend ceiling.

| | **A. Members-only queue in a Durable Object (recommended)** | B. Members and guests, in a Durable Object | C. A polled queue in D1 |
|---|---|---|---|
| Who queues | members (Google sign-in) | anyone; guests keyed on the PM design's peppered `pid` | members |
| Pairing signals | newcomer pool from agreed games, brigade band from `brigade_state`; both soft (§2.2) | the same for members; a guest is a newcomer with a self-declared band | as A |
| Running cost on Free | **$0**, 30 public matches a day; the queue fits Free all day at 10 waiting | **$0**, the same 30 places, spent sooner by a larger pool | **not feasible**: 2.9 times Free's Worker requests at 10 waiting |
| Running cost on Paid (spend ceiling 300 a day) | **$17.70 a month at the cap** | $17.70 at the cap | about $17.70 plus polling: $0 to $23 a month at 10 to 100 waiting (10 million requests included, then $0.30 a million), about $256 at 1,000 |
| Abuse handling | cooldowns, daily limits, locks and reports all stick to an account | a guest's cooldown resets with its site data; a guest cannot be reported a second time (chat-safety design) | as A, plus a polling flood to rate-limit |
| Anti-cheat exposure | map-hack and scripts, at the cost of a Google account | the same, at no cost to the cheater | as A |
| Production steps for the lead | migration tag `mm-v1`, binding `QUEUE`, limiter 1009, an `ACCOUNTS` migration (`queue_tester`; `queue_lock` with slice 4), the secret `QUEUE_LOCK_PEPPER` (slice 4), `flags.casual` row | the same, plus a new secret `RATING_PEPPER` | limiter only; a D1 migration for a queue table |
| Build | 4 slices (§9) | 4 slices, plus guest identity; a guest lock cannot hold | 4 slices, with a pairing that must run under concurrent polls |
| Latency to a match | pushed at once | pushed at once | up to one poll interval (3 s) |
| Fits ranked later | yes: same class, `mm:ranked` | partly: ranked is members-only (its Q8) | no: ranked's design is a Durable Object |

**Recommendation: A.** It is the cheapest to run, the only one whose limits survive a cleared browser, and the one ranked
builds on. B adds pool size at the cost of every abuse control, and is a later step if the waits measured under A are too long.
C is listed so the lead can strike it.

---

## 9. Slices and falsifiable checks

Each slice is one plan of 8 to 12 tasks, landed through a pull request with `gates` and `determinism` green, and an Opus security
review (R5). No slice touches `@lions/sim`. Every check below names the one-line mutation that must turn it red, run once and
put back. Oracles take literals.

**Slice 1: the object and the public room (server).**

| Check | Falsification |
|---|---|
| A guest's upgrade is refused with `closed{signin}`, and no DO request is made | Read the member from a `join` field instead of the cookie: red |
| The PM design's P1 pair-legality table (side ticks × map subsets, KDF v Sarim only on the matchup maps, never Sarim v Sarim), with a literal oracle | Replace `matchupAllowed` with `() => true`: red |
| Newcomer pool: in the first 30 s a newcomer pairs with a newcomer before a veteran; after 3 agreed wins a member is no newcomer | Count wins from every row, not agreed rows: red |
| Same address never paired | Drop `netKey` from the feasibility test: red |
| Accept before room; a no-show is a decline and the other is requeued with their wait kept | Create the room at `found`: the room-create count in the decline test goes red |
| Public room refusals: `/join`, `/advisor`, `kit: 'brigade'`, a `bot` seat, free-text chat | Delete each in turn: five reds |
| At most 34 D1 statements in a pairing wake with 20 feasible pairs; the ninth pair waits | Raise the per-wake mint limit to 20: the statement-count test goes red |
| At most 7 D1 statements on the upgrade, measured with `test-d1-meter.ts` | Read the flag uncached: red |
| The object's request carries no client header: a client-set member, band or address header never reaches the entry | Build the request as `new Request(url, req)`: red |
| A ticket's `player` is never the member id (decode it in the test) | Put the member id in `player`: red |
| `create-public` is refused from outside | Add it to `handleMatch`'s path rule: red |
| A retried mint with the same `offerId` makes one room and spends one place | Mint a new code on retry: the room count goes red |
| The newcomer pool ends after 5 started public matches even when every one was voided | Count agreed games instead of started ones: red |
| Rows and alarms per pairing within PR 1894's pinned bound (≤ 2, ≤ 1) with the real object | Persist each entry on join: red |

**Slice 2: the caps and the switch.**

| Check | Falsification |
|---|---|
| After the 22nd public place of a day (or the 30th open place, or the 37th room: GH-2879's Q3 split settles the "30th" this row was written with; **as built, GH-2892**), the next `join` gets `closed{cap, until}` before the upgrade reaches the object | Off-by-one on the cap, or move the check into the object: red (the DO-request count rises) |
| A public room that ends `expired`, or with a no-show or a face-off leave, gives its place back; one that reaches tick 0 does not | Drop the refund on `expired`: red |
| A public mint with D1 throwing or timing out is refused and both players requeued (fail closed) | Use `admitRoom`'s fail-open path: red |
| Closing `flags.casual` drains the queue at the next wake with `closed{switch}`, and mints nothing more | Read the flag only at the upgrade: red |
| 6 public matches per address a day, across different members | Key the count on the member only: red |
| Question 3's split: guest friend rooms and public rooms stop at 30 together; a member's friend room is refused only by the total 37 | Count a member's friend room in `rooms/open`: red |
| `flags.casual` missing, or any value but `'testers'` or `'open'`, gives `closed{switch}` | Read the flag as open by default: red |
| Under `'testers'`, a member not on `queue_tester` gets `closed{switch}` with no DO request; a member on it reaches the object | Drop the tester clause from the eligibility query: red |
| Before slice 4, `flags.casual = 'open'` admits a tester and refuses a non-tester (`casualMode` has no `open` result) | Map `'open'` to every member in `casualMode`: red |
| Tester status comes from D1 alone: a `join` field, header or query naming the member a tester changes nothing | Read a `tester` field from the join: red |
| A tester made 23 hours ago is refused `closed{new}` | Return early for a tester before the other gates: red |
| A tester removed during a wait is closed `closed{switch}` at the next wake | Read the list only at the upgrade: red |
| The eligibility read is still one statement, the upgrade at most 7 | Read `queue_tester` in its own statement: the meter goes red |
| Adding and removing a tester is journalled (`admin_action`, `tester`) and refused while `flags.admin` is closed | Skip the journal insert: red |
| Under `'testers'`, a non-tester with the day's cap spent (and, separately, a non-tester made 23 hours ago) gets `closed{switch}`, never `closed{cap}` or `closed{new}` | Apply the cap before the tester clause: red |
| Deleting an account removes its `queue_tester` row: a real `DELETE FROM member` on the ACCOUNTS migrations with foreign keys enforced (`accountHarness({ foreignKeys: true })`, as D1 runs), then a count of 0 | Declare `member_id` without `ON DELETE CASCADE`: the delete is refused or leaves the row, red |
| The member's export lists tester status and `added_at`, and never `added_by` | Export the table's every column: red |
| At most 34 D1 statements in a pairing wake with 20 feasible pairs, run with the switch reading `'testers'` (the re-check's widest form) | Read `queue_tester` in its own statement at each mint: the statement count goes red |
| 6 public matches per member a day; cooldown ladder 1, 2, 4, 8, 15 minutes | Freeze the ladder at 1 minute: red |

**Slice 3: the screen (app).** The PM design's P1 rows for the disposer, route order and i18n, unchanged. Added:

| Check | Falsification |
|---|---|
| A signed-out player sees the sign-in, computer and friend choices and opens no socket (jsdom) | Open the socket before the member check: red |
| "Play the computer" opens `/skirmish` with the ticked side and a ticked map, and the queue socket is closed by then | Navigate before the disposer runs: the open-socket count goes red |
| The upgrade URL carries no query string | Append `?member=`: red |

**Slice 4: reports and the identity lock (a precondition for opening beyond the lead's testers, held by `casualMode`, §7 item 5).**

| Check | Falsification |
|---|---|
| A report from a public match reaches the feedback path as `category: "report"` with the reported public id and no other id (the chat-safety design's schema change, with its Worker twin) | Drop the twin's `report` field: the pin test goes red |
| The lead or an admin locks an identity from `/stats/members`, journalled; a locked member's join gets `closed{locked}` | Skip the lock read in eligibility: red |
| The lock survives an account deletion and a new member made by the same Google subject | Key the lock on the member id, or on `id_hash` as the tombstones are: the delete-and-re-sign-in test goes red |
| The lock key is the keyed HMAC of §7 item 3, not a bare hash | Compute it as `sha256(provider + ":" + subject)`: a test that recomputes the bare hash from a known subject must NOT find the row, and goes red |
| Another provider's identity with the same subject string is not locked | Drop the `provider` from the HMAC input: red |
| The lock expires at its term, and `/privacy` states the hash and the term | Make the lock permanent: the expiry test goes red |
| The account-age gate refuses a member made 23 hours ago and admits one made 25 hours ago | Compare against `last_seen` instead of `created_at`: red |
| `'open'` admits a non-tester only with `QUEUE_LOCK_PEPPER` bound; unbound, it admits testers alone and logs the cause | Treat a missing pepper as an empty key: the unbound-secret test admits the non-tester and goes red |
| Under `'open'`, a locked tester is refused `closed{locked}` | Let tester status skip the lock read: red |
| The `/stats` switch refuses "open to all members" while `casualMode` would not honour it | Write the row unconditionally: red |
| Under `'open'` the list gates no one; set back to `'testers'`, it gates again, with no deploy | Delete the list when `'open'` is set: the return-to-testers test goes red |

**The lead's gate before announcing:** the lead and a second member, on two machines and the deployed build, pair three times
(KDF v KDF, KDF v Sarim, Sarim v KDF); one declines once and sees the cooldown; the lead closes `flags.casual` and both see
`closed`, with no deploy. Then the day's dashboard figures for the queue and the three matches are read against §4, within 2
times, before any announcement, and ruling 4's Paid step is taken first.

---

## 10. Questions for the lead

The recommendation comes first in each.

1. **Who can queue.** **Recommended: members only** (§2.1). *Alternative:* guests too (Option B).
2. **GH-205 and the audit line "do not open before GH-205".** **Recommended: the casual queue does not wait for GH-205**
   (§2.2); ranked keeps its own GH-205 condition. *Alternative:* keep the order the 15 Nov audit wrote.
3. **The 30 Nov exemption on Free.** A literal exemption from the total cap could take the account past Free's daily allowance,
   where Cloudflare starts refusing every room, live ones included. **Recommended: keep 37 as the hard total; make 30 the cap for
   public rooms and guest-created friend rooms together** (`rooms/open`), so a member's friend room always has at least 7 places
   guests and the queue cannot take. **Split the 30 into sub-caps**, public 22 and guest friend rooms 8: with one shared 30, three
   anonymous addresses (10 rooms a day each) could close the queue for the day. Both `rooms-ip` and `netKey` reduce IPv6 to its
   /64. On Paid the exemption can be literal, under the spend ceiling. *Alternative:* the literal exemption, accepting the risk.
4. **The public cap on Free: 22 of the shipped 30, not your 28 Oct figure of 12.** The 30 was measured into the shipped budget
   (PR 1894, PR 2131); Q3 splits it between the queue (22) and guest friend rooms (8), leaving members' friend rooms at least 7 of
   the 37. **Recommended: 22.** *Alternative:* 12, which a small evening's demand spends in minutes and which closes the queue
   for most of the day.
5. **Chat and pauses in public rooms.** **Recommended: quick chat only, and one 60 s pause a seat** (the PM design's Q4 and Q5, the
   chat-safety design's §4). *Alternative:* the friend rules.
6. **Large maps.** **Recommended: the four 25-minute maps on Free; add the large ones when Paid is taken.** *Alternative:* all
   eight now, at about 1.4 times the rows a match.
7. **When to announce.** **Ruled 14 Dec ("A + B") for the opening:** testers only, from an admin-kept allow-list, until
   slice 4 ships, and the switch's reader holds that order (§7 item 5). **Recommended for the announcement: open to your
   testers under `flags.casual` on Free; announce only after taking Paid**, as
   ruling 4 says. *Alternative:* an unannounced public beta on Free, with the cap's "closed for today" as the visible limit.
8. **Who can lock a member out of the queue.** **Recommended: you and admins, from `/stats/members`, journalled like a coin
   correction.** *Alternative:* automatic locks from report counts, which invites report brigading.
9. **A queue lock that outlives an account deletion.** **Recommended: yes, for the lock's term** (30 days for a first lock), keyed
   on HMAC-SHA256 of the provider and subject under a new secret, `QUEUE_LOCK_PEPPER` (§7 item 3; the deletion tombstones key on
   `sha256(public_id)` and cannot carry it), and stated on `/privacy` (§7). Without it, a lock is undone by
   deleting the account and signing in again. *Alternative:* the lock dies with the account, and the queue relies on the account
   age and the per-address budget.
10. **The account age to queue.** **Recommended: 24 hours.** *Alternative:* none, or a first finished mission instead.

---

## 11. Security review

An Opus security review (R5, a fresh reviewer with the code) read the first draft on 14 Dec 2026 and checked its claims against
`packages/worker/src/match/`, `packages/worker/src/account/` and `packages/net/`. It found the cited code facts accurate, except
that public rooms have no counter of their own (they bump `rooms/all` against a lower cap; corrected in section 1). Verdict on the
draft: the architecture is sound (a cookie-only member, a Durable Object, signing kept in the game Worker, an internal create path
the internet cannot reach); not ready for the lead until three blockers were fixed.

| Finding | Severity | Where it is answered |
|---|---|---|
| A place charged at mint and never refunded: one address with 5 fresh accounts empties the day by accepting and never arriving | BLOCKER | §3.4 (charge at start, refund before tick 0, per-address daily cap), §6, Q10 (account age), slice 2 |
| `admitRoom` fails OPEN; under an automatic minter a D1 outage means unbounded mints | BLOCKER | §3.4 (the object's count is the ceiling; public mints and eligibility fail closed), slice 2 |
| The report path and the lock in §7 were neither built nor sliced, and deleting the account evaded the lock | BLOCKER | §7 item 3, slice 4 (a precondition for opening), Q9 |
| Re-read (B3 open): §7 said the lock used "the shape the deletion tombstones already use", but a tombstone keys on `sha256(public_id)`, which a re-sign-in replaces | BLOCKER | §7 item 3 now specifies `HMAC-SHA256(QUEUE_LOCK_PEPPER, "qlock:" + provider + ":" + subject)`, its own secret and its own row; slice 4 adds the falsifications; Q9 |
| Re-read (B3 open): nothing in the build stopped `flags.casual` opening to every member before slice 4, and "the lead's testers" named no list | BLOCKER | the lead's ruling "A + B" (14 Dec): §7 item 5 (`casualMode` has no `open` result before slice 4 and needs `QUEUE_LOCK_PEPPER` after it; the `queue_tester` allow-list, admin-kept, read in the eligibility query), §6, §3.3, slices 2 and 4, Q7 |
| A modified client voids every match, never records an agreed game, and stays a newcomer; void penalties hit the victim too | SHOULD-FIX | §2.2 (the pool counts STARTED matches), §6 and §7 (voids reviewed, not punished) |
| The kill switch acted only at the upgrade | SHOULD-FIX | §3.3 (re-read every wake), slice 2 |
| D1 counts low: the sliding refresh is 2, no give-back, no source for seat info | SHOULD-FIX | §3.1 (seat info read once at the upgrade), §3.3 recounted: 6 and 34 (7 and 34 after the B3 re-read, the identity read for the lock key) |
| Client headers could reach the object; the ticket's `player` unspecified | SHOULD-FIX | §3.1 (fresh headers; `player` random), slice 1 |
| A retried mint makes two rooms; `busy` could strand a member | SHOULD-FIX | §3.4 (`offerId`, `busy` expiry) |
| Under one shared 30, three anonymous addresses close the queue; `rooms-ip` keys the raw IPv6 | SHOULD-FIX | Q3 (sub-caps 22 and 8; /64 for both keys) |
| The object's rows keyed by member id with no retention; no `/privacy` text; continent unused; strangers see public id and record | SHOULD-FIX | §3.3 (HMAC keys, daily sweep), §6 (`/privacy` paragraph), §3.1 (no continent), §5.1 (Set up says what the opponent sees) |
| `/advisor` mints without asking the room | SHOULD-FIX | §5.2 (refused at the advisor's `hello`) |
| Only some refusals avoid the object | SHOULD-FIX | §4 (which reasons cost a DO request, and the bound) |
| Requeue MAC prefix; the relay-to-object binding; `create-public` reachability test; a lifetime message cap; a lock during a wait; command ownership is a client check | NOTE | §3.1, §3.3, §6, §7, §8, slice 1 |

The revised document has not been re-reviewed. The build's own R5 review, per slice, is where these answers are tested.
