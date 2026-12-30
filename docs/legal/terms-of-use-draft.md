**DRAFT for the lead and his lawyer. Not legal advice.**

# Terms of use (draft)

Not in force. Not served anywhere. Nothing in the game, the Worker or a store page links to it.

Written 18 Nov 2026 by an AI coding assistant from the repository at `origin/dev` `e1845a77e`. It replaced the draft of 15 Nov (PR 1475). **Third draft, 18 Dec 2026:** every basis re-checked against `dev` of 18 Dec 2026. A clause or question marked **[changed 18 Dec]** differs from the second draft; `README.md` in this folder lists each change and why. The lead decides what goes to the lawyer. The lawyer decides what is true in law. **Updated 22 Dec 2026 (GH-2938):** sections 7, 8, 9, 14 and 15 and questions Q8 and Q19 re-checked against `dev` `48f12dd4b`, for the reporting, block and queue-lock work merged since. A clause or question marked **[changed 22 Dec]** differs from the third draft; other citations were not re-read. **Updated 30 Dec 2026 (GH-1417):** every "Not released yet" mark and the account-age rule checked against `main` `5a628ce8b`; marked **[changed 30 Dec]**. No terms wording was written.

How to read it:

- **Square brackets** hold a fact or a choice only the lead or the lawyer can supply. Nothing in brackets is a guess to keep.
- **Basis** under each clause names the file the clause rests on. If the game changes, the clause may need to change too.
- **Open PR** marks a clause that describes a pull request not merged yet. Read it as "true once that PR lands".
- **Not released yet** marks a clause that is true on `dev` and not on `main` (22 Dec 2026). Publish it only with or after the release that carries it. **[changed 30 Dec]** On 30 Dec no clause carries it: reporting, Block and the public-match lock are on `main`.
- **[changed 30 Dec]** **Struck-through words** are wrong on `main`. They are kept, not replaced, because new terms wording is not written in this pack's checking passes. Each has a note in square brackets after it.
- **Qn** points to the numbered open questions at the end. Those are legal choices. This draft does not make them.

---

## 1. Who we are

These terms are between you and [OPERATOR LEGAL NAME] of [OPERATOR ADDRESS] ("we", "us"). They cover Roaring Lions, a real-time strategy game that runs in your web browser at [GAME ADDRESS], and the online services behind it.

If you get the game through a store, that store's terms also apply. [Which terms win if they conflict: Q3.]

*Basis:* the hosted game is a static app plus a Cloudflare Worker (`wrangler.jsonc`, `packages/worker/src/index.ts`); **[changed 18 Dec]** since 29 Nov the versus rooms run in a second Worker, `roaring-lions-relay` (`wrangler.relay.jsonc`, added by PR 1550; `ROOMS` bound to it by PR 1784, GH-1782). The address today is `roaring-lions.pint12.workers.dev` (`README.md`, "Play it"). The repository names no legal entity (Q1).

## 2. Accepting these terms

By playing you accept these terms. [How they are shown, and whether acceptance is recorded: Q2.]

*Basis:* GH-1417 asks that "a terms document is served and shown at first run". Nothing serves or shows terms today, and no acceptance is recorded (searched `packages/app/src` and `packages/worker/src` for "terms"; not an exhaustive proof).

## 3. The game is free **[changed 18 Dec]**

The web game costs nothing to play today. You do not need an account. [Under the lead's ruling of 4 Dec 2026 the game is to be sold once, with a free demo in the browser. What the web game offers at launch, and whether these terms also cover the bought game: Q21.]

*Basis:* `README.md`, "Play it" ("There is nothing to install and no account"). The ruling: "Premium, not free to play (lead, 4 Dec 2026). The game is sold once. No paid coin packs and no store." (`docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md`, "Ruling recorded here"; its item P0.5 puts the tutorial and the Beit Sahwan arc in the browser and the full game in the desktop build). Not built as a cut yet: `WEB_DEMO_OPEN = false` (`packages/app/src/shell/demo-cut.ts`), so the web build still plays everything, and the demo's "full game" link is null (`FULL_GAME_URL`, `packages/app/src/ui/demo-gate.ts`). The store copy already says the game "is bought once" (`data/store/README.md`, PR 2096).

## 4. Playing as a guest

As a guest, your progress is kept in your browser, on your device. We do not keep it on our server. We store no personal details about a guest on our server, unless you choose to send feedback with contact details (section 9). If you clear your browser's site data, or use another browser, that progress is gone. We cannot bring it back.

*Basis:* the guest stores are browser `localStorage` keys `lions.settings`, `lions.saves`, `lions.brigade.account` and `lions.roar` (`CLAUDE.md`, "The shell"). A guest creates no account and stores no personal details on the server, "unless you choose to send feedback with contact details" (`privacy-page.ts`, first paragraph).

## 5. An account (optional)

- An account keeps your progress on our server, so you can use it on more than one device.
- You sign in with Google. Steam sign-in is paused.
- We ask Google only for an account number. We do not get your email, name or picture.
- You must be at least [MINIMUM AGE] to sign in. [Whether a younger person may play as a guest: Q5.]
- You choose a display name. It must not pretend to be someone else, and it must follow section 8.
- You are responsible for what is done with your account.
- You can download your data and delete your account at any time, on the profile screen. Deletion cannot be undone.
- An account with no sign-in for 36 months is deleted.
- The person who runs the game can see your display name, Player ID and balances, and can correct a coin balance or **[changed 18 Dec]** a brigade-credit balance. Every view and every balance correction is logged, and a correction appears in your data download.
- The person who runs the game can also clear a display name (it is replaced by your Player ID). [This is not logged today and does not appear in your data download: Q19.]

*Basis:* `privacy-page.ts` ("What is stored for a signed-in player", "What the team can see", "For how long", "Your copy and your deletion"; `PRIVACY_MIN_AGE = 16`, the lead's number); the Google `openid` scope only ("Signing in with Google"); Steam paused (`CLAUDE.md`, "Google sign-in (GH-1075 G1 to G5)"); the admin members page (`CLAUDE.md`, `/stats/members`); **[changed 18 Dec]** the credit correction (`packages/worker/src/admin/credits.ts`, GH-1680), which needs both the `admin` and the `credits` flag rows open (whether `credits` is open in production cannot be read from the repository), with credits now held on the server (`brigade_state`) and a credit-journal bullet on `/privacy`; the "blank" action (`packages/worker/src/stats.ts`, `handleBlank`, `/stats/api/members/blank`) runs one `UPDATE profile SET display_name` to the public id, writes no `admin_action` or `coin_journal` row, and needs only the `/stats` password, not `admin_member`. The `/privacy` sentence on logging covers views and balance changes only (`privacy-page.ts`, "What the team can see"). Nothing in the sign-in flow checks age; the page only states it (not verified by an exhaustive search).

## 6. Roar coins and brigade credits **[changed 18 Dec]**

The game has two in-game currencies. Neither costs money, and nothing in the game is sold for money.

- **Brigade credits** are earned by winning campaign missions. They unlock and upgrade units. They cannot be bought.
- **Roar coins** are free. You earn them by playing (a welcome grant, first wins, stars, the campaign, challenges) or from a coupon code. No coupon codes are issued today.
- **You cannot buy coins with real money.** There are no coin packs and no paid coins.
- Coins buy units and upgrade tiers in the Stores, in place of their credit price. Everything coins buy can also be bought with brigade credits, which you earn by playing. Some units are never opened by play alone: they must be bought, with credits or coins.
- **Versus rooms use the same standard kit for both players.** Nothing a player owns, earned with credits or bought with coins, is used there. Coins are never earned or spent in a versus match.
- There are no random or chance-based items. You see what you get before you spend.
- Coins and credits have no cash value. You cannot sell them, swap them, or give them to another person. [Whether to call them a licence and not property: Q7.]
- We may change what coins buy. If it changes, anything you already got with coins stays yours. [No code carries this promise: keep it or drop it, Q20.]

*Basis:* nothing is sold: the lead's premium ruling of 4 Dec 2026 (section 3); the paid side, the coin packs, `PURCHASES_OPEN` and the cosmetics shelf were removed (GH-2043, PR 2088, on `main`), `tools/src/no_paid_surface.test.ts` refuses the name `PURCHASES_OPEN` coming back, and `migrateRoar` clamps the legacy `paid` balance to 0 because "no money exists in this game" (`packages/economy/src/wallet.ts`); GH-2046, the lead's rulings of 4 Dec 2026: earned coins stay as an earned-only reward (ruling 1) and accounts stay (ruling 2); the legacy `paid` zeros stay as a pinned shape unless the lead rules otherwise (GH-2046, 11 Dec, option A). The earn sources `welcome`, `first_win`, `star`, `campaign`, `backfill`, `challenge` (`wallet.ts`, `EarnSource`); `data/coupons.json` is `{"coupons": []}`; coin buys of units and upgrade tiers (`wallet.ts`, `RoarReceipt` kinds `unit` and `tier`; `packages/economy/src/stores.ts`); what coins buy is the lead's 18 Nov rule, which stands (`data/store/README.md`, GH-1378 Q6); credits (`README.md`, "The brigade"; `packages/sim/src/credits.ts`); bought-only units, whose `unlock` is a price alone (`isBoughtOnly`, `packages/sim/src/unlock.ts`; the Stores' `earnedOpen` returns false for them, `packages/economy/src/stores.ts`), for example `demo_tzav`, `heli_peten_gunship`, `at_nlos_team`, `air_medevac_heli`. Versus: the "Bring your brigade" room and the coin kit claim were removed (GH-2045, PR 2093, on `main`): every room is `kit: 'matched'` (`packages/worker/src/match/match-room.ts`), the Worker answers 400 to a kit claim (`kitClaimRefusal`, `packages/worker/src/match/room-fields.ts`), and `packages/app/src/net/coin-claim.test.ts` now pins that coin-bought kit never reaches a room; versus pays 0 coins (A3). No random or paid-chance item: a search of `packages/economy/src` for loot, crate, mystery, spin, gacha finds none. The rows G7 and G7-R the second draft cited are no longer in `docs/HANDOVER.md`, which is now a short pointer. The open PR 2304 (GH-2248, branched upgrade tiers, part of GH-1384, held for the first promotion after 27 Dec 2026) adds choices to what credits and coins buy; it involves no money and changes no clause here.

## 7. Versus play and chat

- Versus is a one-against-one match. You open a room, or join one with its six-character room code. There is no public room list.
- **[changed 30 Dec]** **Find an opponent.** A matchmaking queue pairs a signed-in member with another member, possibly a stranger. The person who runs the game sets who can use it: nobody, testers on a list, or every eligible member. ~~The released game has the queue and can admit listed testers only; opening it to every eligible member is not released yet.~~ **[30 Dec: both can be done on `main`.]** [Who can use it at publication.] ~~An account must be at least a day old.~~ **[30 Dec: the rule is gone.]** A match found this way uses the standard kit, has two human players, no AI advisor and quick chat only (no typed text). The other player sees your display name, your Player ID and, if you allow it, your record. A limit of six public matches a day, per account and per connecting address, ~~is not released yet~~. **[30 Dec: the limit is on `main`; the sentence needs new words.]** [Whether section 8 needs anything more for a room with a stranger, and what we may do to a player who breaks it there: Q8.]
- A seat can be a person (a guest or a member) or a computer opponent (a bot). A bot's operator may declare which AI model plays it.
- A player may invite an **AI advisor** that they run themselves. It talks only to that player. With "assist" it can also propose orders. A proposal is carried out after two seconds unless the player vetoes it. You are responsible for any bot or advisor you bring.
- There is no spectating on the hosted game.
- **[changed 22 Dec]** **Chat.** In a room you open or join with a code, you can type short messages (up to 280 characters) or pick a preset quick-chat phrase. A public match has the preset phrases only. The other player sees them.
- **[changed 22 Dec]** The person who runs the game can switch chat off in every room, quick chat included. The room then says so.
- The room passes messages on and keeps none of them. Nobody checks chat before it is shown. We do not read chat unless a player reports it to us (see Report a player, below).
- **[changed 30 Dec]** **Your controls:** turn chat off in Settings; mute the other player for the rest of the room. You can also block a signed-in player: their chat is then hidden from you, in this room and later ones, in this browser. The list stays in your browser, is never sent, and the other player is not told. A block hides chat only: it does not stop you being matched with them again. A guest can be muted, not blocked.
- **Word filter** **[changed 18 Dec]** (merged with PR 1492): your game hides lines with the worst words, and shows other swear words as `***`. It runs on your device only. You can turn the `***` masking off. You cannot turn the hiding off. A name with a filtered word shows as "Lion".
- **[changed 30 Dec]** **Report a player.** In a public match you can report the other player, from the pause menu, the end screen, or the chat once they have said something. A report holds their Player ID, a reason (cheating, abuse or other), your note if you write one, the time (to the minute) and your game's version. A report made from the chat also holds the last messages your game received in that room (up to ten, yours included, muted and blocked ones too); in a public match those are preset phrases. The report names nothing about you. Only the person who runs the game reads it, and it is never posted publicly. Nothing happens to the reported player automatically, except that your game mutes them for the rest of that room. After 180 days we remove the Player ID, your note and the messages. The game offers one report per match. There is no report button in a room opened with a code, or against the computer.
- **[changed 30 Dec]** **Public-match lock.** If a player is found cheating or abusing others, we can lock their sign-in identity out of public matches for a set time, from 1 to 365 days (30 unless another term is chosen). The lock lasts its term even if the account is deleted and the person signs in again. It does not close the account or keep anyone out of a room opened with a code. A locked player is told that the account cannot join public matches.
- If you play versus while signed in, the match is recorded: the map, the sides, the result, the date, and whether the opponent was a member, a guest or a bot.

*Basis:* room codes (`packages/worker/src/match/code.ts`, `routes.ts`; `docs/superpowers/specs/2026-11-16-versus-chat-safety-design.md` section 1, which on 16 Nov found "no public listing or matchmaking route" (historical: **[changed 18 Dec]** see Find an opponent below); lead ruling D10 on GH-1417: no public listing until S1 to S4 ship, which the lead's "A + B" ruling of 14 Dec narrows: testers may queue before S3 ships, and opening to everyone waits; S3 reached `dev` as PR 2930, not PR 1502); bot seats and `botModel` (`packages/worker/src/match/routes.ts`); the advisor (`packages/net/src/advisor.ts`, `packages/app/src/ui/advisor.ts`, `PROPOSAL_MS = 2000`); no spectating: `POST /api/match/:code/watch` answers 404 unless `env.ARENA_WATCH === '1'` (`packages/worker/src/match/routes.ts`, `watchTicket`), which only the local relay sets (`tools/src/net/local-relay.ts`), not `wrangler.jsonc` (the bot-only and no-chat rules of D11 and PR 1490 apply to that local arena tool); `CHAT_MAX_CHARS = 280` (`packages/net/src/protocol.ts`), one line per seat per 500 ms (`packages/worker/src/match/room-core.ts`, `CHAT_MIN_GAP_MS`), control and bidi characters removed (`packages/net/src/callsign.ts`); quick chat (`packages/app/src/ui/quick-chat.ts`, PR 1488); chat off and mute (`packages/app/src/ui/chat-inbox.ts`, `packages/app/src/settings.ts` `chat.enabled`, PR 1479); the filter (PR 1492, merged 18 Nov: `packages/app/src/ui/chat-filter.ts`, the two tiers, `chat.mask` in `settings.ts`, the name "Lion" in `packages/net/src/callsign.ts`); recorded matches (`privacy-page.ts`, last bullet of "What is stored"). **[changed 22 Dec]** **Chat switch:** env `CHAT_CLOSED` or the `flags` row `chat` drops chat and quick chat in every room, and the lobby says so (`packages/worker/src/chat-switch.ts`, `match/match-room.ts`, GH-2718; on `main`). **Queue:** the server is PR 2233 (GH-687) and the app entry `/versus/public` is PR 2267 (GH-2250), both on `main` (v0.139.0), whose `wrangler.jsonc` binds `QUEUE` and `QUEUE_LIMIT`. The entry is drawn only while `GET /api/account/open` says `queue: true` (`packages/worker/src/queue/availability.ts`, the `casual` flag row; its value in production cannot be read from the repository, and the opening steps `gh687-open-testers` and `gh687-open-flag` are done by hand). **[changed 30 Dec]** On `main`, `testers` admits listed testers only, and `open` admits every eligible member while the secret `QUEUE_LOCK_PEPPER` is bound (`queue/casual-mode.ts`, GH-2877; the deploy step that set the secret was removed as finished, PR 3244). Which value the `casual` row holds today cannot be read from the repository. The tester list is `queue_tester`. **[changed 30 Dec]** The 24-hour account age is gone: `queue/eligibility.ts` no longer holds `ACCOUNT_MIN_AGE_MS` (GH-3241; `data/release-notes/v0.142.0.json`). The closed reason `new` and its line stay in the protocol and the client. Six a day: `publicPerDay` and `publicPerNetDay` (`queue/protocol.ts`, GH-2892 and GH-2910; **[changed 30 Dec]** on `main`). A public room is "standard kit, `pace: 'realtime'`, quick chat only, `mode: 'versus'`, both seats `kind: 'human'`" (`packages/worker/src/match/public-room.ts`), and the room drops typed chat there (`match/match-room.ts`). What the opponent sees is the Set up screen's notice (`packages/app/src/ui/versus-public.ts`). **Block and report** (**[changed 30 Dec]** on `main`; PR 1502 closed unmerged and was rebuilt): Report player (PR 2918, GH-2911; `packages/app/src/net/report-target.ts`, `ui/report-dialog.ts`, `feedback/report.ts`), the server's `report` category (GH-2877; `packages/worker/src/feedback-meta.ts`, `feedback-ingest.ts`), chat lines, chat Report and Block (PRs 2928 and 2930, GH-2249; `packages/app/src/chat/block-list.ts`, `ui/chat-inbox.ts`, `ui/net-chat.ts`, `feedback/report-once.ts`); the 180-day scrub (`purgeExpired`, `packages/worker/src/feedback-triage.ts`); `privacy-page.ts`, "Public matches, reports and queue locks". Two limits of the block: after a reload of a room opened with a code no member ID is kept, so a blocked member's lines show until the next room (the commit of PR 2930), and the list keeps the newest 200 (`BLOCK_MAX`). **Lock:** `packages/worker/src/admin/queue-lock.ts`, `admin/config.ts` (`LOCK_DAYS_DEFAULT` 30, `LOCK_DAYS_MAX` 365; `/privacy` words the default as "30 days for a first lock"), `queue/lock-key.ts`, and the line shown to a locked player (`versus.public.closed.locked`, `packages/app/src/i18n/en.json`). `README.md` still says there is no matchmaking. [What we may do about a player who breaks section 8: Q8.]

## 8. How you must behave

Do not:

- harass, threaten, bully or abuse anyone;
- post hateful content, or content that demeans people for their race, ethnicity, nationality, religion, sex, sexuality or disability;
- post sexual content, or anything that sexualises a minor;
- share anyone's personal details, your own included, in chat or in a name;
- pretend to be another player, the person who runs the game, or anyone else;
- cheat in versus: change the game to gain an edge, or interfere with a match or a room;
- attack, overload, probe or scrape our servers or other players' accounts;
- send false or abusive reports, or flood the feedback or report forms;
- use the game for anything unlawful.

If you find a security problem, tell us privately (section 13). [Whether to promise not to act against good-faith security research: Q9.]

*Basis:* the Worker is origin-checked and rate-limited (`packages/worker/src/origin.ts`, `rate-day.ts`); **[changed 22 Dec]** the game offers one report a match (`packages/app/src/feedback/report-once.ts`, which a reload resets), and the server takes 10 notes a day from one address, shared with feedback, and 60 reports a day in all (`FEEDBACK_IP_PER_DAY`, `REPORT_PER_DAY`, `packages/worker/src/feedback-ingest.ts`), **[changed 30 Dec]** with up to 60 more places for an address's first report of the day (`FIRST_OF_DAY_RESERVE`), beside the per-minute `FEEDBACK_LIMIT`; lead ruling D7's cap of 5 a session is not what shipped, as a report carries no session ID; versus is lockstep and both machines check every order (`packages/net`; `CLAUDE.md`, package layout).

## 9. Feedback you send

- The Feedback link on the menu, and a tab in the pause menu, send us a note. It carries the game version, the graphics card, the screen size and the mission state.
- You choose whether to add a screenshot, a replay (bugs only) and a way to contact you.
- After 180 days the screenshot, the replay, your contact and the IDs that link the note to you are removed. The note text and the game details stay.
- We may copy what a note says into a public issue on GitHub. That copy never carries your name, tester label, contact or IDs. A screenshot goes public only if we attach it by hand.
- **[changed 30 Dec]** Player reports (section 7) and privacy requests (section 13) travel the same way but follow their own rules. Neither is ever posted to GitHub, and a report's note is removed after 180 days.
- Do not put other people's personal details in feedback.
- [What permission you give us to use your feedback: Q10.]

*Basis:* `README.md` ("Feedback"); `POST /api/feedback` (`packages/worker/src/feedback-ingest.ts`); the optional `contact`, up to 120 characters (`data/schemas/feedback.schema.json`); the 180-day purge (`purgeExpired`, `packages/worker/src/feedback-triage.ts`; **[changed 18 Dec]** `RETENTION_MS` now lives in `packages/worker/src/retention.ts`, still 180 days); the prefilled GitHub issue is a step the lead takes by hand, and never carries a tester name, contact or id (`docs/superpowers/specs/2026-10-08-in-game-feedback-design.md` section 5.4; `CLAUDE.md`, "Hosting, telemetry, feedback"). The privacy request form (**[changed 18 Dec]** PR 1481, merged 23 Nov) and **[changed 22 Dec]** player reports (GH-2877, GH-2911, GH-2249; **[changed 30 Dec]** on `main`) travel through the same endpoint, under their own rules (sections 7 and 13): a `report` row's context and note are cleared at 180 days (`purgeExpired`), and no GitHub link is built for a `privacy` or `report` row (`packages/worker/src/feedback-triage.ts`).

## 10. Usage reports

On the live site, the game sends anonymous usage, crash and performance reports, tied to a random ID. They are kept until about 180 days after the ID was last seen. Turn them off in Settings (Privacy), with `?notrack` in the address, or with your browser's Do Not Track or Global Privacy Control setting. The privacy page at `/privacy` lists exactly what is sent.

*Basis:* `privacy-page.ts`, "Anonymous usage, crash and performance reports"; `EVENTS_RETENTION_MS` = 180 days (`packages/worker/src/ingest.ts`). **[changed 18 Dec]** New since the second draft: crash reports from a desktop build reach the Worker behind their own `crash` flag row (`packages/worker/src/crash-ingest.ts`, GH-1414). The packaged desktop build sends no usage reports, never reaches `/api/account/*` and posts no feedback (`tools/desktop/policy.mjs`); it does post crash reports to `/api/crash` unless the player's usage switch turns them off (`tools/desktop/crash.mjs`). [What these terms say about the desktop build: Q21.]

## 11. The code, the art and the data

- **The code** is source-available under the PolyForm Noncommercial License 1.0.0 (the file `LICENSE`). That licence, not these terms, says what you may do with the code. Copies taken while the code was under MIT (before 18 Sep 2026) stay under MIT.
- **Contributions** are accepted under the Contributor License Agreement (`CLA.md`), with a DCO sign-off.
- **The art, sound, data and text** (everything under `data/`, `art/` and `assets/`) are all rights reserved, apart from the third-party material below. You may play the game. You may not copy, sell or share the art or data outside it. Copies taken while it was under CC BY-SA 4.0 (before 30 Aug 2026) stay under that licence.
- **Third-party material keeps its own licence.** These terms take away no right you have under it:
  - libraries such as three.js (MIT) and Rapier (Apache-2.0);
  - fonts under the SIL Open Font License 1.1 (`assets/fonts/OFL-*.txt`);
  - a courtesy credit to Meshy, under CC BY 4.0, for AI-generated 3D art (`art/ATTRIBUTION.md`);
  - chat word lists adapted from LDNOOBW, CC BY 4.0, Shutterstock (`data/chat/LICENSES.md`; **[changed 18 Dec]** they landed with PR 1492, and `data/LICENSE.md` now carves them out of "all rights reserved").
  - **[changed 18 Dec]** three sound recordings from Freesound under CC0 (`data/audio.json`, small arms, PR 1906).
- The credits screen lists the libraries, the fonts and the AI-generated material.
- **The project's own sound carries open labels.** **[changed 18 Dec]** `data/audio.json` marks 56 sound entries made by the project's own scripts as CC0, and the main theme and its two mission beds as CC BY 4.0 (now flagged "licence unconfirmed" and left out of a commercial build). These labels conflict with "all rights reserved" above [Q18].

*Basis:* `LICENSE`; `CONTRIBUTING.md`, "Licensing and sign-off"; `CLA.md`; `data/LICENSE.md`; `art/ATTRIBUTION.md`; `data/chat/LICENSES.md`; the credits screen (`packages/app/src/credits-data.ts`, `packages/app/src/ui/credits.ts`). Licence counts read from `data/audio.json` on **[changed 18 Dec]** 18 Dec: 59 `CC0-1.0`, 25 `LicenseRef-owned`, 3 `CC-BY-4.0`. Of the 59 CC0 entries, 44 are "generated by tools/gen_audio.py" and 12 "generated by docs/polish/audio/engines/engine_candidates.py" (their `source` fields); the other 3 are third-party Freesound recordings (PR 1906, GH-1904). On 18 Nov the count was 60 CC0, 48 of them from `gen_audio.py`. The 3 CC BY entries cover 5 files: the main theme (`music/holding_the_perimeter.mp3`) and its calm and battle beds (an `.ogg` and an `.m4a` each). All three are credited to the project lead. The theme's own entry says it is AI-generated from a prompt. **[changed 18 Dec]** All three now carry "licence unconfirmed (item 3)", and a commercial build leaves them out (PR 2196, GH-2156). The generator is now known from the file's C2PA record to be Google's generative AI; the product, plan and terms are still unrecorded (`docs/ASSET_PROVENANCE.md`, "Open items for the lead", item 3; GH-2071). `data/LICENSE.md` claims "all rights reserved" over everything in `assets/`, where these files live, and carves out only the LDNOOBW word lists. See Q11 and Q18.

## 12. The setting

The game is fiction. Its countries, towns, factions and people are invented. Enemies are defined by how they fight, never by ethnicity, nationality or faith. The game shows war, including harm to civilians and people taken captive, without blood or gore.

*Basis:* `docs/GDD.md` section 2; `docs/campaign/storyline.md` (the naming rule in section 2.4; D12). **[changed 18 Dec]** D12 was rewritten on 8 Dec (ruling 6, made; its issue GH-2076 is still open): "The opening's chain of events is the fiction's own." A later arc, The Long Ground, takes its shape from a real war's public record, named in a design dossier in this source-available repository (`docs/campaign/the_long_ground/dossier.md`), never in game text. The detail is in `age-rating-questionnaire-draft.md`, 1.13. [Whether to say anything about the story's real-world reference: Q12.]

## 13. Contact

- **Your data** (a copy, an export, a deletion or a correction): use the private request form at `/privacy/request`. It is read only by the person who runs Roaring Lions, and it is never posted to GitHub.
- **Security problems:** use GitHub's private vulnerability reporting, as `SECURITY.md` and `/.well-known/security.txt` say.
- **Anything else about these terms:** [LEGAL CONTACT: Q4].

*Basis:* **[changed 18 Dec]** PR 1481 (the form, `SECURITY.md`, `security.txt`), merged 23 Nov and live since the v0.135.0 deploy of 24 Nov (PR 1760; `packages/worker/src/privacy-request.ts`, `security-txt.ts`); the lead's rulings C1 to C5 on GH-1417. The exact wording is in `privacy-contact-paragraph.md`.

## 14. No promises about availability

- The game is provided "as is" and "as available".
- It may have bugs. It may be slow, offline, changed or stopped at any time.
- **[changed 30 Dec]** Features can be switched off without a new release: accounts, Google sign-in, feedback, versus chat, server-held credits, the matchmaking queue, desktop crash reports and the versus record each have a switch today. The privacy form closes with the feedback switch, and so do player reports.
- Saves and progress can be lost, on your device or on our server.
- [Warranty wording, any cap on liability, and the consumer rights no contract can remove: Q13.]

*Basis:* the D1 `flags` rows `accounts`, `google`, `steam`, `admin` and `feedback`, and the `FEEDBACK_CLOSED` switch (`CLAUDE.md`, "Dev instruments"); **[changed 18 Dec]** also `credits` (GH-1680), `casual` (the queue, `packages/worker/src/queue/availability.ts`), `crash` (`crash-ingest.ts`), **[changed 22 Dec]** `chat` (with the env `CHAT_CLOSED`; `chat-switch.ts`, GH-2718) and `records` (the versus record writer, `packages/worker/src/match/record.ts`, which already existed on 18 Nov and was missed); Steam sign-in is paused today.

## 15. Ending

- **You** can stop playing at any time. With an account, you can delete it on the profile screen.
- **We** may [suspend or close an account, or keep a player out of versus,] if these terms are broken (Q8).
- **[changed 30 Dec]** We can lock a sign-in identity out of public matches for a set time (section 7).
- **We** may close the online services. [The notice period, and what happens to accounts and coins then: Q14.]
- [Which sections survive the end of these terms: Q15.]

*Basis:* "Delete my account" (`privacy-page.ts`). **[changed 30 Dec]** One lockout tool exists, on `main`: the queue lock (GH-2877, `packages/worker/src/admin/queue-lock.ts`, from the members page, behind the admin gates and `QUEUE_LOCK_PEPPER`). Only the queue reads it (`queue/upgrade.ts`, `queue/matchmaker.ts`), so it keeps nobody out of a room opened with a code. No tool to suspend or close an account was found. The admin page can otherwise clear a display name, correct a balance and add or remove a queue tester (`packages/worker/src/stats.ts`, `packages/worker/src/admin/`; not an exhaustive search).

## 16. Changes to these terms

We may change these terms. The date at the foot shows the latest change. [How we tell players about an important change, and whether they must accept again: Q16.]

## 17. Law and disputes

[Governing law, courts, and any dispute process: Q17.]

---

Last updated [DATE AT PUBLICATION].

---

## Open questions for the lead and the lawyer

This draft answers none of these. Each lists options, not a choice.

1. **Q1 Operator.** Who is the contracting party: the lead as a person, or a company? Its name and address are needed here and on the privacy page.
2. **Q2 Showing and accepting.** Options: a Worker-served, script-free `/terms` page like `/privacy`, linked from the menu; a first-run notice in the shell with a link; a click-to-accept at sign-in only; a click-to-accept for everyone. Must acceptance be recorded, and where? A guest has no server record.
3. **Q3 Store terms.** When a store build exists (Steam, GH-200), which terms win: the store's, these, or a split by topic? **[changed 18 Dec]** Now a live question: under the premium ruling the desktop or store build is the full, bought game (Q21).
4. **Q4 General contact.** C1 ruled out an email address for privacy requests. Do the terms need a general or legal contact? Options: the feedback form; a GitHub link; a postal address; a role address on a domain the operator owns. **[changed 18 Dec]** The lead ruled on 27 Nov that Discord is the one community channel (GH-1420); its invite is not supplied yet (open PR 2729 leaves `COMMUNITY_URL` empty). A community channel is not a legal contact, so this stays open.
5. **Q5 Minimum age.** The privacy page says 16 (`PRIVACY_MIN_AGE`). Options: 16 everywhere; a floor per market; a separate floor for versus chat. Is stating the age enough, or is an age question needed? What do the terms say about a guest under the floor?
6. **Q6 Paid coins.** **[changed 18 Dec]** **Moot:** nothing in the game is sold (the premium ruling of 4 Dec 2026; GH-2043 removed the paid side). The sale of the game itself is Q21.
7. **Q7 What coins are.** Say coins are a revocable licence with no property right, or say nothing? What may happen to a balance when an account is deleted or closed, or the service ends? **[changed 18 Dec]** Narrowed: coins are an earned-only reward (GH-2046, ruling 1, 4 Dec), so no money is ever at stake.
8. **Q8 Enforcement.** **[changed 22 Dec]** What may the operator do to a rule-breaker? Beyond the player's own mute and block, two tools exist: clearing a display name, and (**[changed 30 Dec]** on `main`) locking a sign-in identity out of public matches. No tool closes or suspends an account, or keeps anyone out of a room opened with a code. Options: stop there; add one or both of those tools. What notice or appeal is owed? A locked player is told only "This account cannot join public matches", with no reason or end date. Report is offered in public matches only: should a room opened with a code offer it too? Does section 8 need more for a room with a stranger?
9. **Q9 Security research.** Promise not to act against good-faith research, or stay silent?
10. **Q10 Feedback permission.** What does a sender grant: nothing stated; a licence to use the note to improve the game; a licence to publish a summary on GitHub?
11. **Q11 `data/LICENSE.md` carve-out.** **[changed 18 Dec]** **Built:** `data/LICENSE.md` now carves the LDNOOBW material and the `data/chat/filter.*.json` lists out as CC BY 4.0 (PR 1492, on the lead's rulings of 16 and 17 Nov). The lawyer's review of the wording is still open.
12. **Q12 Real-world reference.** **[changed 18 Dec]** Changed: since ruling 6 (8 Dec, GH-2076) the opening's chain of events is the fiction's own (`docs/campaign/storyline.md`, D12), but The Long Ground arc takes its shape from a real war's public record, named in a design dossier in this source-available repository (`docs/campaign/the_long_ground/dossier.md`). Options: say nothing; a short note in the terms; a note on the store page only.
13. **Q13 Liability.** Warranty wording, any cap, and the consumer protections that apply anyway in each market where the game is offered.
14. **Q14 Shutdown.** How much notice before the online services close? Is a final data download offered? **[changed 18 Dec]** Coins at shutdown are earned coins only (Q7).
15. **Q15 Survival.** Which sections outlast the terms (licences, feedback permission, liability, law)?
16. **Q16 Changes.** How is a change announced: a date on the page only; a notice at next sign-in; a fresh acceptance?
17. **Q17 Law and venue.** Governing law and courts, or a dispute process.
18. **Q18 Open labels on the project's own sound.** `data/LICENSE.md` says everything in `assets/` is all rights reserved, but `data/audio.json` labels the project's own sound with open licences:
    - **[changed 18 Dec]** 56 entries made by the project's own scripts (`tools/gen_audio.py`, `engine_candidates.py`) are labelled CC0. Is CC0 meant, given the game will be sold? If yes, `data/LICENSE.md` needs a carve-out; if no, the labels need changing. (Three more CC0 entries are third-party Freesound recordings; their CC0 is the uploader's. They live in `assets/`, over which `data/LICENSE.md` still claims all rights; its one exception covers only `data/chat`.)
    - The main theme and its two beds (3 entries, 5 files) are labelled CC BY 4.0 and are AI-generated; **[changed 18 Dec]** the generator is known to be Google's generative AI, but the product, plan and terms are not recorded (`docs/ASSET_PROVENANCE.md`, "Open items for the lead", item 3). They are flagged "licence unconfirmed" and left out of a commercial build (PR 2196). What rights does the operator hold in them, and is CC BY the right label?
    - The two beds' `source` fields in `data/audio.json` point to "docs/ASSET_PROVENANCE.md, Status item 3". That item is about Meshy meshes. The pointer should read "Open items for the lead", item 3. This pack does not edit data; it is listed for the lead. Still unfixed on 18 Dec.
19. **Q19 Clearing a display name.** The admin can clear a member's display name with only the `/stats` password, and nothing records it (`handleBlank`, `packages/worker/src/stats.ts`). Options: log it in `admin_action` like a balance change, so it shows in the member's download; require `admin_member` as the members page does; or say on `/privacy` and in the terms that it is not logged. **[changed 22 Dec]** A second gap: a queue lock, and a change to the tester list, are logged in `admin_action`, but the data download takes only its `coins` and `credits` rows (`packages/worker/src/account/tables.ts`; current tester membership is exported, the lock is not). `/privacy` promises the export for balance corrections. Options: export them too; say they are not exported.
20. **Q20 Coins that buy units.** **[changed 18 Dec]** **Moot as to money.** The second draft asked how the terms should treat paid coins that buy units, usable against other players. Since then the lead ruled the game premium (4 Dec 2026: no paid coin packs, no store), GH-2043 removed the paid side, and GH-2045 removed the "Bring your brigade" room, so no owned kit, earned or bought, reaches another player. Its parts (a), (a2), (b) and (d) fall away. Still open: (c) whether to keep the promise that anything already got with coins stays yours if what coins buy changes (section 6); it now concerns earned coins only.
21. **Q21 The game is sold.** **[changed 18 Dec]** New. The lead ruled on 4 Dec 2026 that the game is sold once, with a free demo in the browser (the tutorial and the Beit Sahwan arc) and the full game in a desktop build (`docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md`, P0.5). Not built as a cut yet (`WEB_DEMO_OPEN = false`). Open: whether these terms cover the bought game or the store's terms do (Q3); price, tax, refund and withdrawal rules for the sale; what section 3 says once the web game is a demo; and what the terms say about a desktop build that sends no usage reports and has no accounts.
