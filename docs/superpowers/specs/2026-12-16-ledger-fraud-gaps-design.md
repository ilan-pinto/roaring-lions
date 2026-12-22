# What the server ledger and fraud limits still lack after accounts A2 and A3 (GH-2565, part of GH-205)

Status: a design note for the lead. It rules nothing. Every option marked **Decision for the lead** is a choice the lead
makes. Written against `origin/dev` at f2058deba (16 Dec 2026), and refreshed against a69318f8f (18 Dec 2026): line numbers, the credit day cap, and gap G2d. Docs only: no code, migration, deploy, secret or
production read.

**The frame is the lead's ruling of 4 Dec 2026 on GH-205.** Accounts stay: cloud saves, versus results and the earned Roar coin balance. Coins are earned only, and nothing may sell them. The guard is
`packages/worker/src/account/no-paid-surface.test.ts`. It walks every route in `ACCOUNT_ROUTES` and goes red on any purchase
field, any non-zero `paid` field, or any purchase path (its header, lines 1-12). Below it, `walletWrite` throws on a
non-zero `paid` (`account/coin.ts:99`). Everything below assumes that ruling. No option here sells a coin, or opens a way
to.

**One fact governs every recommendation below: nothing an account earns reaches another player.**
- **Not versus.** It is standard kit only since GH-2045: a seat carrying a bought tier, a branch pick or a Store special is refused
  (`packages/net/src/config.ts:501-528`). Versus pays nothing (`match/record.test.ts:148` "versus_pays_nothing (A3-7)").
- **No transfer.** No route moves coins or credits between members (the route table, `account/routes.ts:64-133`).
- **Nothing others see.** The cosmetics shelf is closed: nothing grants a cosmetic (`account/cosmetics.ts:3`), and a profile
  refuses a crest or frame the member does not own (`account/profile.ts:126-127`).

A forged balance therefore buys the forger's own single-player campaign and nothing else.

## 1. Each done-means line against what dev enforces

The lines come from four places:
- GH-205's body (WP-ST6);
- the audit of 10 Nov (GH-205's first comment);
- the audit of 15 Nov (its second comment, D11);
- the ruling of 4 Dec (its third).

| # | Done-means line | Where it comes from | What dev enforces today | Code | Test | State |
|---|---|---|---|---|---|---|
| L1 | One app-side `LedgerStore` adapter for the brigade account, the unlocked chapters and the cosmetic inventory; the local one stays for offline play; the server one is authoritative for balances bought with money | GH-205 body | **Coins:** a signed-in device's store never writes the wallet: `writeRoar`, `restoreRoar` and `resetAccount` throw `ServerCoinsError`, and the journal balances. **Credits and the brigade:** server-held only while `flags.credits` reads `'open'` (closed by default, `account/member.ts:22-27`); closed, the campaign body's brigade is stored as the device sent it (gap G2c). **Chapters:** the campaign ledger is stored as sent (`PUT campaign`). **Cosmetics:** a server column, `wallet.cosmetics`, read-only until the shelf opens (`cosmetics.ts:1-4`) | `app/src/account/account-store.ts`; `account/coin.ts` (`walletWrite`); `account/campaign.ts:192-198` (`brigadeBody`) | `account-store.test.ts` "server_coins_only"; `invariants.test.ts` "the_journal_balances (A2-8)"; `credit-routes.test.ts:356` "the forged brigade of a victory body lands nowhere" (flag open) | **Done for coins; credits wait on the flag.** Nothing is bought with money, so the money-bought half has nothing to hold |
| L2 | Rate and size limits on new accounts | GH-205 body | **New members:** 5 a day per address while the IP secret is set (`limits.ts:19-27`; an IPv6 /64 counts as one address), 500 a day overall. **Sign-in starts:** 50 per address, 5,000 overall. **Writes:** 400 a member a day, 20,000 overall, and every write route is budgeted. **Per-minute:** `ACCOUNT_OP_LIMIT`, 60 requests a minute per address (`wrangler.jsonc:173-177`, applied at `account/routes.ts:181`) | `account/limits.ts`; `account/config.ts`; called at `google.ts:218` and `steam.ts:207` | `limits.test.ts` "the sixth account from one ip, and the 501st overall, are refused (A1-7)", "IPv6 addresses in one /64 share…", "opBudget refuses the 401st write…"; `budget.test.ts` A2-25 | **Done for rate.** "Size limits" came from the money design (`docs/superpowers/specs/2026-10-01-roar-coin-shop-design.md:181`, the first-24-hours purchase limit). With nothing on sale the line has no object |
| L3 | Monitoring of spending patterns | GH-205 body; audit 10 Nov | None. `/stats/members` shows one member's `coin_journal` when the lead looks that member up. Nothing scans for a pattern or flags anyone | `members-page.ts` | none | **Open: gap G3** |
| L4 | A replay audit | audit 10 Nov | None for campaign results. The client records a finished mission and replays it with the build that made it (GH-2104, PR 2107). Not recorded: a resumed mission, the tutorial, or a recording that cannot be whole (`app/src/net/mission-recording.ts:15-19`). Another build refuses the replay (`:27`). The Worker never receives a recording | `app/src/net/mission-recording.ts`, `mission-replay.ts` | `net/mission-recording.test.ts` | **Open: gap G4** |
| L5 | Results and the coin ledger are server-held | audit 15 Nov | **Coin ledger:** server-held (L1). **Versus results:** server-held. Only an agreed result counts: two reports that differ void the record, a compared hash pair is required, and a lone report is an inert `agreed = 0` row. **Campaign results** (`stars`, the ledger) are client-asserted and stored either way (`victory.ts:7-9, 265-284`; `PUT campaign` checks no result). Only the coins and credits wait on a plausible start: its own, for this mission, at least the mission's win floor old and at most 7 days old, used once | `match/room-core.ts` (`recordOf`); `victory.ts:146-197` (`startOf`, `plausible`), `:299-305` (the start marked used) | `victory.test.ts` "A2-16 the_floor_withholds_coins", "a_nonce_is_used_once", "a_nonce_for_another_mission_pays_nothing", "a nonce older than the age limit pays nothing", "a_nonce_is_the_members_own" | **Open for campaign results: gaps G1, G2, G2b, G2c** |
| L6 | A forged result is rejected in a test that goes red under mutation | audit 15 Nov | **Campaign results:** a forged one is not refused. It is **bounded**: stars clamped 0 to 3, world missions only, each award paid once per earn record, the claim's evidence measured against the lifetime record. **Versus results:** a result reported by both seats is recorded. One person can hold both seats (L2 allows 5 new members a day per address), but versus pays nothing (`match/record.test.ts:148`), so a forged record moves only a W-L line | `economy/src/earn.ts:58` (`clampStars`), `:68`, `:72-76`; `account/claim.ts:347`, `:446` | `claim.test.ts` "a_forged_record_is_bounded (A2-4)", "a_forged_balance_is_a_ceiling (A2-3)"; `invariants.test.ts:200` "the_bound_holds (A2-21)", which pins the ceiling at `CEILING_PILOT` 1,460 and goes red if data raises it | **Bounded, not refused** |
| L7 | Gate B6 passes | audit 15 Nov | That audit's gate B6 is defined in `_coord/audit-2026-11-15/roadmap-80.md`, which is not in this repository (recorded in `docs/agent-notes/shell-and-ui.md:502`, GH-2589). The `B6` in `docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md:92` is a different item, the replay viewer | none | none | **Not assessable from the repository**. The lead or the manager holds the audit file |
| L8 | The ledger's shape waits on G7, one currency or two, and on WP-ST5 | GH-205 body ("Waits on") | G7 (GH-199, closed) settled two currencies, which never mix (spec guard G3, `earn.ts:22-25`). The 4 Dec ruling made both earned only, so the Steam store work ST5 waits on no longer bears on this ledger | | | **Moot** |
| L9 | Brigade coupons | audit 10 Nov | Shipped (PR 755). Real codes only, from the server's own list. Each pays once a member (`coupon_use`), through `POST coupon` (`account/spend.ts:172`) or a claim, which caps coupon coins at 800 a member (`CLAIM_COUPON_COINS_CAP`, `claim.ts:383`) | as cited | `claim.test.ts` "a_coupon_claim_is_capped_per_member (A2-22)" | **Done** |
| L10 | The feature is behind `?accounts` | audit 10 Nov | No longer: accounts are on by default on a production build on a real host (`app/src/account/enabled.ts`, `accountsEnabled`; `docs/agent-notes/shell-and-ui.md`, "Accounts A2") | as cited | | **Done** |
| L11 | "A forged win pays up to 925 coins" | audit 15 Nov | 925 was the earn table over 29 missions (`invariants.test.ts:21`). Today it is 1,460: G1 below | as cited | `invariants.test.ts:24-25` | **Superseded by G1** |

## 2. The gaps, with the forged request that still pays

These ceilings hold on today's data:
- 48 world missions (`worldMissionIds(parseWorld(world))`), 6 of them in the challenge index (`hasChallenge`);
- win floors (`minWinSeconds`) from 7 s to 110 s.

The coin earn table is `EARN` in `earn.ts:34`: 100 welcome, 10 for a mission's first win, 5 a star, 100 for completing the campaign. That is
**100 + 48 × 10 + 48 × 3 × 5 + 100 = 1,400 coins per earn record**. The challenge coin, 10 once for each of the
6 missions in the index, is paid **once per member for life**: victory refuses it when `earn_lifetime` holds the flag
(`victory.ts:204-206`). So the most a member ever holds from the table is **1,460**, the figure `invariants.test.ts:24-25`
and `claim.test.ts:162-163` pin.

The claim's own header now gives the same two figures, 1,400 and 1,460 (`claim.ts:6-7`, refreshed by GH-2589).

### G1. A forged campaign victory pays the whole table, again after each reset

**The forged requests** (a signed-in member, any account):
1. `POST /api/account/mission/start {op_id, missionId}` once for each of the 48 world missions. Any world mission id is
   accepted, open or not (`victory.ts:80`). `missionStart` stores each start as its own op and counts none that are still
   unused (`victory.ts:70-92`), so all 48 can be open at once. 48 requests fit inside the per-minute limit of 60 (L2).
2. Wait 110 s, the largest floor (`data/accounts/min_win_seconds.json`; floors from 7 s to 110 s). The starts age in
   parallel, so the wait is one floor, not the 2,347 s the 48 floors add up to.
3. `POST /api/account/victory {op_id, missionId, stars: 3, start, base, campaign: {ledger, brigade, tutorialDone}, challenge: true}`
   for each mission. The `campaign.ledger` lists all 48 in `campaign.completed_missions`.
   - `roarEarn` reads `stars` and that ledger as sent (`victory.ts:203-207`).
   - `campaignComplete` is judged on the sent ledger (`earn.ts:76`).

**What it costs the forger:** 96 writes of the member's 400 a day (`OPS_PER_MEMBER`, `config.ts:26`), and about three minutes.

**Ceiling: 1,400 coins per earn record, plus the 60 challenge coins once.** `POST reset-free` (`spend.ts:269-315`) empties
`earn` but not `earn_lifetime` (`spend.ts:283`). Victory pays against `earn` (`victory.ts:207`), so after a reset the same
requests pay 1,400 again. The reset also takes the balance and every free entitlement to zero (`resetFree`,
`economy/src/wallet.ts:400-425`), so **a member never holds more than 1,460 table coins**. Coupon coins (L9) come on top,
from real codes only.

**Reach:** the forger's own single-player Stores (see the opening).

### G2. A forged claim pays the same table in one request, once

**The forged request:** `POST /api/account/claim` with a device wallet whose `coins.free` is high, and a ledger that
shows every world mission won at 3 stars and the campaign complete. The 60 challenge coins need `challenge: true` flags
in the device wallet's `earn.missions`, because a ledger proves none (`economy/src/challenge-earn.ts:42-44`). They are
bounded by the challenge index (`claim.test.ts:162`, "GH-1395: a forged challenge flag on every mission is bounded by the challenge
index").
- The claim pays `earnDifference` and `challengeDifference` against `earn_lifetime` (`claim.ts:347`, `:350`).
- The device balance is a ceiling, not an amount (`:446`).
- It needs no start, so it waits for no floor.

**Ceiling: 1,460 coins, once per member for life.** `earn_lifetime` survives the reset and is raised by every victory that
pays (`victory.ts:226`), so a second claim, before or after a reset, pays nothing more. Coupon coins come on top, capped
at 800 (L9). Limits: 5 claims a day (`CLAIMS_PER_DAY`, `claim.ts:248`), 20 devices a member (`DEVICE_CLAIMS_MAX`,
`claim.ts:270`).

**Reach:** as G1.

### G2b. Forged credit facts pay credits, while `flags.credits` is open

**The forged request:** a plausible victory (G1's steps 1 and 2) whose `credit: {carrying, fielded, lost, roe}` claims a
perfect mission.
- **Parse:** the facts are only shape-checked (`victory.ts:110-113`).
- **Grant:**
  - clamps them to the mission's bound (`credit-grant.test.ts` "the clamp: facts past the bound price at the ceiling, never above it");
  - pays only the improvement over the best already paid on the start's scope record (`credit-grant.ts:89-92`);
  - pays only when the stars the facts imply equal the body's `stars` (Q7, `credit-grant.ts:80-88`).

**Ceiling: 11,171 credits a UTC day, repeatable.** The per-mission records reopen:
- `reset-free` clears `paid` and `campaign_paid` (`spend.ts:295`);
- `credits/new-campaign` clears `campaign_paid` and keeps the balance (`credit-spend.ts:158`).

So the lasting bound is the day budget, `CAMPAIGN_CREDITS` (`economy/src/stores.ts:80`; `credit-grant.ts:93-95`; pinned by
`credit-grant.test.ts:216` "Q2: the day cap stops at 11,171 granted…"), up to `CREDIT_BALANCE_MAX` (`credit-grant.ts:37`).
It is not the queue's twin of the same ladder, `QUEUE_LADDER_CREDITS` (11,174, `queue/eligibility.ts:21`), which has
not moved with it.

The 48 mission ceilings sum to **11,935** (`data/accounts/credit_bounds.json`, the `ceiling` of each entry). That is more
than one day's cap, so a forged campaign's worth of credits takes two UTC days. A capped grant records only what it paid,
and a later win pays the remainder (`credit-grant.ts:18-22`; the same Q2 test).

**Reach:** as G1. Credits buy only single-player Garage items (`decideCreditSpend`, `economy/src/credit-spend.ts`).

### G2c. While `flags.credits` is closed (the default), the brigade is whatever the device sends

**The forged request:** `PUT /api/account/campaign` (or a victory) whose `campaign.brigade` carries any credit balance,
every unlock and every tier.
- With no server row, `brigadeBody` keeps the body's brigade and only re-applies the stored branch picks (`campaign.ts:192-198`, `brigadeBody`, which calls `keepStoredPicks` at `:93`).
- The flag is closed unless it reads `'open'` (`member.ts:22-27`).

**Ceiling: none.** This is the design before GH-1680 C8: the credits stay on the device until the lead opens the flag.

**Reach:** as G1.

### G2d. A member can lower their own matchmaking band to 0

This one goes in the other direction: looking newer than they are, not richer. The casual queue's eligibility read
(GH-687 slice 1) cuts a member's service record into a band from 0 to 4. The record is the sum of `paid` from one of two
places (`queue/eligibility.ts:32`, the `COALESCE` in `ELIGIBILITY_SQL`):
- `brigade_state.paid`, whenever the member has that row, whatever `flags.credits` reads;
- when there is no such row, the stored campaign's brigade `paid` (`upgrade.test.ts:348`, "with no brigade_state row the
  stored campaign's brigade is read").

**The forged requests.** Which one works depends on the flag and on whether the member has a row:

| State | `PUT /api/account/campaign` with `brigade.paid` = `{}` | `POST /api/account/reset-free` |
|---|---|---|
| Flag closed (the default), no row | Lowers: the brigade is stored as sent (G2c) | Lowers: it writes `brigade: emptyAccount()` into the stored campaign (`account/spend.ts:301-303`) |
| Flag open, no row yet | Does not lower: the PUT seeds the row from the STORED brigade (`campaign.ts:374`) and ignores the sent one (`campaign.ts:198-199`) | Lowers: it seeds the row, then writes `paid: {}` (`spend.ts:289-297`) |
| Flag open, a row | Does not lower (as above) | Lowers: `paid: {}` (`spend.ts:295`; pinned by `credit-routes.test.ts:244-248`) |
| Flag closed, a row (after a rollback) | Does not lower: the band reads the row, which neither route touches while closed (both seed or read it only when open: `campaign.ts:374`, `spend.ts:289`) | Does not lower |

Either way the next queue entry reads band 0 (`upgrade.test.ts:340`, "the band is the service record cut into five: 0
credits band 0…"). A reset costs the member every credit and free coin they hold; the closed-flag PUT costs nothing.

This contradicts the casual-queue design's table, which says a member cannot lower the service record
(`docs/superpowers/specs/2026-12-14-casual-queue-design.md:100`).

**Ceiling:** band 0, from any band. No coins and no credits are paid.

**Reach: another player, but weakly.**
- The band only breaks a tie in a pair's first 30 s in the queue (`queue/pairing.test.ts:76`, "in the first 30 s the
  closer band wins a tie, and after 30 s the band is ignored"; `eligibility.ts:19-20` calls the band a soft preference).
- The newcomer pool, the protection that matters, is decided by the member's AGREED versus games and wins
  (`eligibility.ts:67`). Those are server-held (L5). The pool itself is released after 60 s in the queue
  (`queue/pairing.test.ts:72`, "after 60 s the pool is ignored").
- A member under 24 hours old cannot queue at all (`ACCOUNT_MIN_AGE_MS`, `eligibility.ts:22`).

### G3. Nothing watches for a pattern

**What is missing:** no report, alert or flag names a member who forged G1, G2 or G2b.

**What is on the server, and for how long:**
- **`account_op` rows, for 30 days.** The daily sweep deletes them after `OP_TTL_MS` (`account/sweep.ts:130`, `config.ts:17`). These are each start's `at` and each victory's answer. A victory row does not record which start it used (it stores the answer, `op.ts:36`), so a start-to-victory gap has to be paired by mission id.
- **The journal rows, kept with the member:** their `at` and `detail.source` (`coin_journal`, `victory.ts:222`).
- **The member's `created_at`.**

48 first wins inside one floor's span reads plainly in the journal. No forged request is needed: this gap is the absence
of a reader.

### G4. No replay audit of a campaign result

**What is missing:** the Worker never asks for a mission recording, so no result is ever checked against the mission
that produced it. This is the only way to REFUSE a forged campaign result (L6) rather than bound it.

**Limits any audit inherits** (`mission-recording.ts:15-19, 27`):
- a resumed mission and the tutorial are never recorded, so a forger can claim a resumed run;
- a replay needs the exact build that made it.

## 3. Options per gap

Costs are estimates in agent-days. "D1" is the added queries per request, measured against the Free plan's 50 per
invocation (a batch counts as one query).
- **Today's victory route:** 24 of 50 on its retry path with the credits flag open (`budget-nonce-replay.test.ts:146-150`, pinned exactly), and 12 on the path at `:213-217`.

### G1 and G2, coins from a forged result

| Option | What it does | Cost | D1 | Trade |
|---|---|---|---|---|
| **G1-A. Accept** | No behaviour change. The ceiling is already pinned: `invariants.test.ts:200` "the_bound_holds (A2-21)" drives victories, resets and claims at random, and goes red if data raises the 1,460 | 0 | 0 | The forger gains only their own campaign |
| G1-B. Pay only a mission open in the STORED ledger | At `victory`, pay first-win and star coins only when `missionOpen` held at the start. `missionStart` already computes it as `scope` (`victory.ts:87-88`) | 1 day | 0 (the start already reads the campaign) | Weak: `PUT campaign` stores a client-written ledger (L5), so a forger PUTs an open ledger first. It stops a one-step forge, not a two-step one |
| G1-C. A day cap on earned coins | A `rate_day` scope (`acct-coins`) like `acct-credits` (`credit-grant.ts:35`), capping table coins paid a member a UTC day. The value is the lead's | 1-1.5 days | +1 (a `countToday` read); the bump rides the batch | Spreads a forge over days without lowering its ceiling; too low a value would delay an honest long session's coins |
| G1-D. Sampled replay audit | G4-B below | see G4 | see G4 | The only option that refuses rather than bounds |

**Recommendation (decision for the lead): G1-A, with G3-B.**
- **Why:** under the 4 Dec ruling the coins reach no other player (the opening). Refusing a forged result (G1-D) costs far
  more than the harm today, and G1-B is defeated by one extra request.
- **When to revisit:**
  - when anything earned first reaches another player, such as a cosmetic shown on a profile once a shelf grants one;
  - when a ranked ladder pays anything (`packages/worker/src/ranked/`).

### G2b and G2c, credits

| Option | What it does | Cost | D1 | Trade |
|---|---|---|---|---|
| **G2-A. Accept, and open `flags.credits` on the GH-1680 plan** | No new build. Opening the flag (C8, the lead's step) closes G2c: the body's brigade is then ignored (`victory.ts:27-30`; `credit-routes.test.ts:356`), and G2b's day bound applies | 0 | 0 | Credits stay single-player either way |
| G2-B. Credit facts from the recording | Price credits from the recording's end state, not the body's facts. Needs G4-B's upload | with G4-B, +1 day | 0 at victory | Only worth it if G4-B is built |

**Recommendation (decision for the lead): G2-A.** The flag's opening is already the lead's step on GH-1680. This note
asks nothing new of it.

### G2d, the band

| Option | What it does | Cost | D1 | Trade |
|---|---|---|---|---|
| **G2d-A. Accept, and correct the casual-queue design's table** | No behaviour change. The design's "Can a member lower it?" cell is changed to say how (G2d) | 0.25 day, docs only | 0 | The band stays lowerable. It only ranks a pair while both have waited under 30 s (`queue/pairing.ts:91`) |
| G2d-B. Read the band from a record nothing clears | While the member has a `brigade_state` row, sum `credit_journal` rows instead of `paid`. A reset adds a `reset` row and deletes none (`credit-routes.test.ts:310`); only a member delete removes journal rows (`account/tables.ts:53`). The sum must keep only the `grant` rows a victory paid. A coupon's credits are also `grant` rows (`spend.ts:240`, `source: 'coupon'`), and a 10,000-credit coupon alone would read band 4. It must also count a migrated member's history, which is one `migrate` row whose delta is the BALANCE, not the sum of `paid` (`credit-migrate.ts:94`). Unhandled, every migrated veteran would read band 0 until new grants land. Without a row, it falls back to the campaign brigade as today | 1.5 days (the migrate answer is the hard part, and the lead's) | 0: a subquery inside the one eligibility statement, which must stay one statement (`eligibility.ts:11-13`) | Closes the reset path only for members with a row. With the flag closed and no row, both the PUT and the reset still lower it. A sum of grants can pass the ladder's total after resets, but the band already stops at 4 (`bandOf`, `eligibility.ts:56`) |
| G2d-C. G2d-B, plus opening `flags.credits` | G2-A's step, after which every member is seeded into a row on their next credits route (GH-1680 C6, `account/credit-migrate.ts:2-6`) | G2d-B's | as G2d-B | Closes the PUT path, and the reset path once G2d-B reads the journal. It waits on the lead's GH-1680 step |

**Recommendation (decision for the lead): G2d-A now, and G2d-B when the band becomes more than a tie-break.** For
example, when it gates a pool, as the newcomer count does (`eligibility.ts:67`).

### G3, monitoring

| Option | What it does | Cost | D1 | Trade |
|---|---|---|---|---|
| G3-A. Nothing | | 0 | 0 | A forge is invisible until someone looks a member up by hand |
| **G3-B. A read-only `/stats` report** | Behind the same gate as `/stats/members` (the `/stats` password and an admin game session). It lists members whose journal shows a pattern: for example 10 or more first wins within an hour of `created_at`, or within one win floor of each other. It is computed when the page is viewed, from `coin_journal`, with a row cap (`read-capped.ts`) | 1.5-2 days | 1-2 per page view; 0 on any player route | Read-only, lead-run, no schema change, no cron. The thresholds are the lead's. The start-to-victory gap reaches back only 30 days (G3) |
| G3-C. A flag written by the cron | The same scan in the daily cron, writing a flag row that an admin page reads | 2-3 days plus a migration | Retention pass: 27 of 50 today, so there is room. Main pass: 49 of 50, so there is none (`cron.ts:5-6, 20-21`) | Adds a table and a cron step to the budget the sweeps already spend |
| G3-D. A structured log line | `console.log` a JSON line from `victory` and `claim` when a win lands near its floor | 0.5 day | 0 | Costs no query. Logs age out and nothing aggregates them without a tool |

**Recommendation (decision for the lead): G3-B.**
- It answers GH-205's monitoring line with no player-route cost, no migration and no cron change.
- It shows whether G1 or G2 happens at all before anyone pays for G4.

### G4, a replay audit

| Option | What it does | Cost | D1 | Trade |
|---|---|---|---|---|
| **G4-A. Not now** | Keep the recording client-side | 0 | 0 | No forged campaign result can be refused; L6 stays "bounded" |
| G4-B. Upload, then audit a sample offline | `victory` carries the recording (`replay-file.ts`'s format), or a later op does. The server keeps a sample. A lead-run tool replays it with the deterministic sim, on the build that made it, and compares the outcome with the paid stars | 5-8 days | +0 to +1 at victory (the write can ride the batch). Storage is the real cost: a recording's size is not measured here, and today's body limit is `CAMPAIGN_BODY_MAX` (264 KiB) | Refuses after the fact, through an admin `coin_journal` correction (kind `admin`, `admin/coins.ts`). Needs a migration or an R2 binding, a `/privacy` line and the lead's call on retention. A resumed run has no recording, so the audit must treat "no recording" as unaudited, not as forged |
| G4-C. Replay inside the Worker | Replay before paying | not costed | | A run can last up to the mission's `time_limit_s`, which is at least twice `target_minutes` (CLAUDE.md, "A mission"). At 20 Hz that is tens of thousands of sim ticks, and its CPU cost inside a Worker is unmeasured. Not recommended without a measurement |

**Recommendation (decision for the lead): G4-A now, G4-B when G1's revisit triggers fire.** The recording already exists
(PR 2107), so most of G4-B is the upload, the storage and the tool.

## 4. What closes GH-205, if the lead takes the recommendations

GH-205 could close, as earned-only, once three things are done:
1. G3-B's report is built;
2. `flags.credits` is open (G2-A, already the lead's GH-1680 step);
3. the lead has read L7, gate B6.

The manager would file each as its own issue. L1 (coins), L2, L9 and L10 are done; L8 and L11 are moot or superseded.
L4, L5 and L6 stay "bounded, not refused" by the lead's choice. The revisit triggers above go into the issue that
records that choice. G2d is not a GH-205 line: its correction belongs to the casual queue's issue (GH-687).
