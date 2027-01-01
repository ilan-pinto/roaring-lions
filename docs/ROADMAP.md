# Roaring Lions: Roadmap (DRAFT)

> **Status: DRAFT, approved as a draft by the lead, 19 Nov 2026. Not published: publishing is the lead's call.**
> It is not linked from the game or the site. Nothing here is posted until the lead publishes it. Three things need the lead's eye before it goes out:
> the grouping of work under the two dated milestones (see "Judgement calls to confirm" at the end), the wording in
> "What we are not planning", and the Discord invite, which the lead creates (the channel itself was ruled on 27 Nov).
> The dated milestones were re-checked against dev on 18 Dec 2026 (see the appendix).

Roaring Lions is a real-time strategy game about the Kedem Defense Forces (KDF) and the Sarim Brigades,
inspired by modern Middle East conflicts. This page says what we are working on and what we are not. We
promise only what is written here, and only the two dates given.

## The two dates

| Milestone | What it is | Target date |
|---|---|---|
| **Skirmish** | Play a full match against the computer | **12 February 2027** |
| **Play with a friend** | Matches against a friend online, and with a friend against the computer | **16 April 2027** |

No other item on this page has a date. "Later" means after those two, in the order listed, not on a
schedule. If a date moves, this page changes first.

## Toward Skirmish (12 February 2027)

Play a match against the computer without needing a friend. Most of this is already in the game.

- **Shipped: a computer opponent.** Play a computer commander from the versus lobby, or from Skirmish on
  the main menu, on your own device with no room and no network, and no hidden switch. The game says plainly
  what it does: it builds units where the match has an economy, defends its ground and holds income zones.
- **Shipped: three levels for the computer.** Easy, Medium and Hard, each shown as what it is: Easy and
  Medium hold back part of the computer's force (its tanks when it plays the KDF, its anti-tank teams when
  it plays Sarim), and Hard fields its whole force, the same as yours. At every level it sees only what its
  own units see and gets nothing extra.
- **The computer can play either side** (KDF or Sarim) on every versus map and in every win mode. Shipped
  everywhere but one place: The Long Crest, the newest map, which waits for the computer's check there and
  opens to it only if the computer plays its matches through.
- **Sarim on every versus map and in free play.** In free play this has shipped: pick Sarim on any map.
  In versus, a KDF-versus-Sarim match is played on three of the eight versus maps today: Annihilation on
  all three, and Destroy the camp on two. The goal is to open them all. Points race and Capture the flag
  failed a fairness check for a KDF-versus-Sarim match and stay closed unless a later check passes.

## Toward Play with a friend (16 April 2027)

- **Co-op against the computer.** Two players share a room against one or two computer commanders. It is
  offered in the lobby with no switch, and reconnecting after a drop works as it does in a one-on-one
  match.
- **Shipped: rooms stay connected through game updates.** Since 29 November 2026, updating the game no
  longer drops a match in progress.

## Later, in this order, with no dates

### Campaign: missions that make you spend and choose

- **Shipped: income and production on at least half the missions.** Holding ground earns money and builds
  units on 25 of the 49 missions.
- **Objectives where saving everything stops working.** On the economy missions, hoarding money and doing
  nothing should lose, and calling in fire support should be worth the cost.
- **A few missions where the enemy has a camp of its own** and builds against you. Only in missions that
  declare it.
- **Shipped: Beit Sahwan II asks something of you.** A player who gives no orders loses it instead of
  winning by waiting.
- **Shipped: a second campaign arc.** The Long Ground adds 19 missions: Qasr Liwan, Bir Tarsha, Jurf Nadi
  and Mina Sahil, and a fourth mission at Khan Rafid.
- **Shipped: three campaign difficulty settings** (Easier, Standard and Harder), chosen on the campaign
  board and changeable between missions.
- **Shipped, on six missions: replay value.** Optional amendments to a mission's orders, and a named
  challenge that pays Roar coins when you beat it.
- **Either/or upgrade branches** on at least ten unit types, with the Garage showing what you give up. They
  are built and waiting to be switched on.
- **Shipped: save and resume in the middle of a mission.**
- **Shipped: why did that unit die?** A one-line cause (weapon, which side was hit, whether it penetrated,
  whether it was pinned) on the unit card and in the debrief.
- **A better first hour.** We are fixing what stalls first-time players in the tutorial, from watching new
  testers.

### Factions and the computer commander

- **Sarim grows to 15 playable unit types** with their own production menu, including an armoured vehicle
  that KDF weapons must actually penetrate.
- **Doctrines.** Three per side; you pick one before a match. Each changes your unit menu, your cap and one
  signature call.
- **A smarter commander.** It already defends its ground and holds income zones. Next, it scouts before
  committing, changes its build to answer what it sees, and pulls back from a losing fight.

### Online

- **A ranked one-on-one queue** with a rating and a penalty for leaving, once results can be trusted from the
  server. Ranked will be described in the game only once it is open.

### Language, sound and look

- **Launch languages:** English plus Simplified Chinese, Russian, German, French and Spanish (Spain).
  Brazilian Portuguese follows right after launch. Unit names and mission text are already in the language
  files, and draft German, French, Spanish and Russian translations exist; today the game can be played in
  English only.
- **Spoken briefings and radio lines** with captions.
- **Ambience.** The ambience beds have been off since 9 October. They come back only after a redesign and a
  new mix.
- **Dusk that reads as clearly as day.**
- **Ground beyond the edge of every map**, instead of an abrupt edge. Three maps have it so far.
- **One art style for props and terrain dressing.**
- **Shipped: finished features that were switched off** each got a decision: switched on, or removed.

### Getting the game to more players

- **Performance.** Shipped: a notice if your browser is drawing without a graphics card, and a suggestion
  (never an automatic change) to switch to Low quality if frames run slow. Next: a tested minimum spec. We
  will not claim "300 units at 60 fps" anywhere until measured figures support it.
- **A free demo on Steam**, a trailer and store screenshots.
- **Shipped: Roar coins are free.** You earn them in the campaign, and they buy units and upgrade tiers as
  credits do. Nothing in the game is sold for money. A match against a friend fields the standard kit for
  both sides, whatever either of you owns.
- **Crash reporting and clearer legal pages.** Shipped: the web game sends anonymous crash reports, with an
  opt-out in Settings, and a privacy page with a private request form. Next: crash reports from the desktop
  build, and clearer terms of use.

## What we are not planning

- **No third playable side for now.** There are two: KDF and Sarim.
- **No playable opposition sides in the campaign.** Sarim and any other opposing side are playable in
  versus, skirmish and free play only.
- **No combat rebalancing before late spring 2027.** Core combat balance is deliberately paused until its
  scheduled window; until then we add content and fix what is broken, but do not retune how units fight.
  (New units that already fit the current cost band, and mission objectives, can still be added.)
- **No named real-world war, people, place, operation or faith.** The game is set in an invented region.

## Community

**Discord** is our one community channel for now: talk to us and to other players there. We are not
opening GitHub Discussions or a Steam forum yet.

Join: **[INVITE LINK: the lead creates the server and its invite, then fills this in]**

---

## Appendix for maintainers (remove before publishing)

Remove the status banner at the top of the page too: it speaks to the lead, not to players.

### Basis

Built only from the lead's rulings of 16 Nov 2026 on GH-1378 (all twelve), the lead's ruling of 18 Nov 2026
("I want users to be able to use coins to buy new units. That's the leading rule.", relayed on GH-1378 and
GH-1415, which reverses the first half of ruling 6), the lead's second ruling of 18 Nov 2026
("coin-bought units work EVERYWHERE, PvP included; the 29 Sep 'no pay-to-win' (G7) rule is RETIRED.",
relayed by the PM; it answers judgement call 5; a third ruling the same day keeps standard-kit rooms equal), and from the open issues of the "80 programme". Issue
GH-1420 sets the constraint: the roadmap promises only what a ticket covers. There is no GitHub label
`roadmap-80` (the label list has none); the programme issues were found by the sentence
"reach 80 on all twelve audit dimensions" in their bodies. They carry a phase (P1 to P6) in their body, not a
GitHub milestone.

### The community channel: the lead's ruling, 27 Nov 2026

Relayed on GH-1420: "open a Discord as the one community channel for now. No GitHub Discussions or Steam forum
yet. The lead creates the server, because an account and the invite are the lead's. A small follow-up then adds
the invite link where the roadmap and the in-game feedback point players, as player-facing copy for the lead."
The page's "Community" section says so, and its invite is a bracketed blank until the lead creates the server.
Nothing in the repository creates, links or names a server. The in-game link is GH-2720 (open: it wires the link,
hidden until an invite is supplied); this page adds no app string.

Before the invite goes out, the Discord notes in the comparison below still apply: a written code of conduct
(drafted 22 Dec, held for the lead: [`docs/community/code-of-conduct-draft.md`](community/code-of-conduct-draft.md),
GH-2932; it also drafts the rules-channel text, the report path and the direct-message policy, and re-checks the
minimum age), at least one moderator besides the lead, a rules channel, a report path, and a
policy on direct messages, because Discord admits players from 13 in most places **[verify]** where the game's
draft terms sign in from 16.

### The pointer line: HOLD FOR LEAD: copy

One line, for the roadmap's Community section and for the in-game feedback once the invite exists. It is drafted
here, not in any app string (no `en.json` edit; GH-2720 wires the link and its own copy):

> **HOLD FOR LEAD: copy.** "Talk to us and other players on Discord: [INVITE LINK]."

### Re-check of the dated milestones against dev, 18 Dec 2026

Read from `origin/dev` at a69318f8f. `origin/main` at 9c3490367 (the 17 Dec promotion, which the live site deploys from)
agrees on every fact below, so "shipped" here also means live. Each change, with the ticket behind it:

| Item | Change | Ticket | Evidence on dev |
|---|---|---|---|
| A computer opponent | Marked shipped; "from the lobby or from free play" becomes "from the versus lobby, or from Skirmish on the main menu"; "labelled plainly as a basic opponent" becomes what the lobby says it does | GH-1388 (closed 27 Nov, shipped), GH-2058 (Skirmish from the main menu, closed 14 Dec) | `versus.cpu.start`, `versus.cpu.note`, `skirmish.title`, `skirmish.lead` in `en.json`; `ui/skirmish.ts` |
| Three levels for the computer | Marked shipped; the handicap example replaced by what each level holds back, for either side | GH-1389 (closed 27 Nov; PRs 1549 and 1616) | `data/computer/levels.json` (KDF: 2, 1, 0 Lavi; Sarim: 8, 4, 0 `atgm_cell`); `versus.cpu.level.*` |
| The computer plays either side | Marked shipped except The Long Crest; "every open versus map" becomes "every versus map", with the one exception named | GH-1390 (closed 27 Nov); the exception is open GH-2356 | `net/computer/open-cells.ts`: 31 of the 32 cells a room can play are open, and the 32nd, `long_crest` mirror annihilation, is closed as unread (`open-cells.test.ts` pins both counts) |
| Sarim on every versus map and in free play | Free play marked shipped; the versus count made exact (three of the eight versus maps, Annihilation on all three, Destroy the camp on two); the Points race and Capture the flag sentence says the check failed, not that it may | Open GH-1381 | `FACTION_MATCHUP_MAPS` (`tel_marum`, `wadi_tarfan`, `wadi_tarfan_l`) of `VERSUS_FAIR_MAPS` (eight); `WIN_MODE_FAIR_FACTION_CELLS` (`camp` on the two Wadi Tarfan maps, `points` and `flag` empty; the 16 Nov probe, PR 1507); `SANDBOX_SIDES` and `&side=` in `sandbox-help.ts` (PR 1582) |
| Co-op against the computer | No change: still open, covered by its ticket (see judgement call 6) | Open GH-1392 | Nothing on dev |
| Rooms stay connected through game updates | Marked shipped, from 29 Nov 2026 | GH-1397 (closed 14 Dec): the relay is its own Worker in production since v0.135.2; a game-Worker deploy mid-match left both seats connected (its 29 Nov comment, check 4.2.3) | `docs/agent-notes/relay-split.md`; PRs 1784, 1550, 1810, 2019 |

No dated line was dropped: every line that is not shipped is covered by an open ticket (GH-1381, GH-1392,
GH-2356). One finding outside this page, for its own ticket: a level has one blurb whichever side the computer
plays (`blurb_key` in `data/computer/levels.json`, shown by `ui/skirmish.ts`), and the easy and medium blurbs
name the KDF's Lavi tanks, so a computer playing Sarim is described as leaving tanks at home when it holds back
anti-tank teams.

**The undated "Later" items were outside GH-2653.** Its fresh review of 18 Dec found the stale income count
there (18 of 40, now 25 of 49). They were re-checked on 18 Dec under GH-2733, in the next section.

### Re-check of the "Later" section against dev, 18 Dec 2026 (GH-2733)

Read from `origin/dev` at a69318f8f; `origin/main` at 9c3490367 carries the same missions, strings and switches
read here. Every item, with the change and the ticket behind it:

| Item | Change | Ticket | Evidence on dev |
|---|---|---|---|
| Income and production on half the missions | Marked shipped; 18 of 40 becomes 25 of 49 | GH-1386 (closed 18 Nov) | 25 of the 49 files in `data/missions/` author `resources.income_zones` |
| Objectives where saving stops working | None | Open GH-1387 (the Tel Marum III purse trial, draft PR 2090) | |
| Enemy camps in a few missions | None | Open GH-1387: the lead's ruling of 2 Dec chose its slice S3, enemy camps on three clearances | `validate:data` still refuses `enemy.production` (D7) |
| Beit Sahwan II asks something of you | Marked shipped; the internal sentence on how it was done dropped | Ruling 12 of GH-1378 (PR 1483) | The 19 Nov fact-check |
| A second campaign arc | Marked shipped, with what shipped (19 missions); "about ten missions in two or three towns, aiming for six hours or more" dropped: it shipped larger, and the lead's ruling of 22 Nov (recorded on GH-1396) restated the hours bar as 5.5 designed hours with tester hours beside it | GH-1396 (still open for the tester hours) | `qasr_liwan` 5, `bir_tarsha` 5, `jurf_nadi` 4, `mina_sahil` 4 and `khan_rafid_4` in `data/missions/` and `data/campaign/world.json` |
| Three campaign difficulty settings | Marked shipped, with their names | GH-1394 (closed 27 Nov; PRs 1504, 1548) | `difficulty.*` in `en.json` |
| Replay value | Marked shipped on six missions; "a third star for a named challenge" becomes a challenge that pays Roar coins (the challenge counts toward no star) | GH-1395 (closed 27 Nov) | `amend.*` and `amend.pays` in `en.json`; six challenge files in `data/challenges/` |
| Either/or upgrade branches | Says they are built and waiting to be switched on (the lead ruled on 27 Nov to switch them on about a month later) | Open GH-1384 | `BRANCHES_OPEN` is `false` (`packages/data/src/branches-open.ts`) |
| Save and resume | Marked shipped | GH-1393 (closed 27 Nov) | The 19 Nov fact-check (PR 1478) |
| Why did that unit die? | Marked shipped | GH-1380 (closed 27 Nov) | The 19 Nov fact-check (PR 1435) |
| A better first hour | None | Open GH-1408 | |
| Sarim grows to 15 types | None | Open GH-1382 | |
| Doctrines | None | Open GH-1383 | |
| A smarter commander | Says it already defends its ground and holds income zones; the rest stays as next | Open GH-1391 | `versus.cpu.note` in `en.json` |
| A ranked queue | None | Open GH-1399 (parked behind the casual queue, 4 Dec) | |
| Launch languages | Russian added to the draft translations | Open GH-1406, GH-1407 | `data/locales/` and `packages/app/src/i18n/` hold `de`, `es-ES`, `fr`, `ru`; `LOCALES` is English only |
| Spoken briefings | None | Open GH-1404 (parked) | |
| Ambience | "only if the lead approves them by ear" becomes "after a redesign and a new mix": internal process words out of player text | Open GH-1405 (parked) | `AMBIENCE_ENABLED` is `false` |
| Dusk | None | Open GH-1403 | |
| Ground beyond the edge | Adds "three maps have it so far" | Open GH-1402 | `backdrop` blocks on `ein_qasab_3`, `jebel_matar`, `wadi_halam_4` |
| One art style for props | None | Open GH-1401 | |
| Finished features switched off | Marked shipped | GH-1400 (closed 30 Nov) | |
| Performance | The notice and the Low suggestion marked shipped; the minimum spec stays next | GH-1411 (closed), open GH-1412, GH-1413 (its minimum-spec part) | `softwareHint.*`, `qualityHint.*` in `en.json` |
| A free demo, a trailer, screenshots | None | Open GH-1418, GH-1419 | |
| Roar coins buy units | Rewritten to what ships: coins are free, earned in the campaign, buy what credits buy; nothing is sold; a friend match fields the standard kit. Dropped: the twelve-campaign pace and "Bring your brigade", which the premium ruling retired | GH-1415 (closed), GH-2043 (closed: no paid client path remains) | `stores.about`, `stores.lede`, `stores.honest.coins` in `en.json`; no "Bring your brigade" string |
| A first shelf of cosmetics | **Dropped**: no open ticket. GH-1416 closed on 4 Dec as obsolete under the premium ruling | GH-1416 (closed), GH-2043 | |
| Crash reporting, terms and privacy pages | The web game's crash reports with an opt-out and the privacy page with its request form marked shipped; the desktop build's crash reports and clearer terms stay next | Open GH-1414, GH-1417 | `settings.reports` in `en.json`; `/privacy` and `/privacy/request` in the Worker |

**The premium ruling of 4 Dec 2026** (recorded in `docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md`): the
game is sold once, with no paid coin packs and no store. It reverses the money side of the 18 Nov rulings in "Basis"
above and of judgement call 5, and retires the cosmetics shelf. The "Ruling to page-text map" rows for ruling 6 and
the two 18 Nov rows describe the page before it; the page now follows the premium ruling.

### Community channel comparison, 19 Nov 2026 (kept for the record)

Written when the channel was the lead's to choose; the lead chose Discord on 27 Nov (above). Its Discord part is
the checklist for opening the server. Its platform facts are still marked **[verify]**.

**Source status.** The web pages cited below could not be opened from the drafting session (the sandbox
blocks those hosts). The platform facts below are therefore the drafter's recollection of each vendor's
public terms, marked **[verify]**. The lead, or a later session with network access, should open each URL
and confirm before this section is published or acted on. The repository facts (no code of conduct, no
report feature, the draft sign-in age) were read from the repository.

#### Summary

| | Discord | Steam community forum (Steam Community hub) | GitHub Discussions |
|---|---|---|---|
| Cost | Free to host a server **[verify]** | Free; the hub comes with a Steam app page **[verify]** | Free on public repositories **[verify]** |
| Exists today | No | No: needs the store page (GH-203) and a Steam app first | No (a repository setting to switch on); the repository is already public |
| Who needs an account | A Discord account | A Steam account | A GitHub account |
| Moderation tooling | Roles, AutoMod, audit log, verification levels **[verify]** | Developer and community moderators, flag and delete tools **[verify]** | Maintainer moderation: lock, delete, block, report **[verify]** |
| Real-time chat | Yes | No (threaded forum) | No (threaded) |
| Fit with players | Largest gaming chat audience | Players who already own or wishlist the game | Developers, bug reporters and contributors |

#### Discord

- **Cost.** Free to create and run a server. Paid Nitro and server boosts are optional extras and are not
  needed. **[verify]**
- **Moderation.** Someone has to be present. It needs at least one trusted moderator plus the lead as
  backstop, written rules, a rules channel, a report path, and a place for patch notes (an announcement
  channel). Tooling: roles and permissions, AutoMod keyword and spam rules, timeouts and bans, an audit log,
  and a server verification level. **[verify]** Discord's Community features have setup requirements such as
  a verification level and a content filter. **[verify]** The time a real-time server needs is not published
  by Discord; the hours a week depends on server size and is **not stated here because no source supports a
  number**. The lead should decide how many hours someone is willing to be present, since real-time chat
  invites real-time problems.
- **Code of conduct.** The repository had none on 19 Nov; a draft has been held for the lead since 22 Dec
  ([`docs/community/code-of-conduct-draft.md`](community/code-of-conduct-draft.md), GH-2932). A written code of conduct would be needed before
  opening, and Discord's own Community Guidelines would apply on top.
- **Privacy and age.** Discord's terms set a minimum age of 13 in most places and higher in some countries
  **[verify]**. The draft terms for this game set 16 as the age to sign in, so a Discord server could admit
  players the game's own sign-in does not. Players' Discord identities and messages are held by Discord, not
  by us; a server with minors needs an explicit policy on direct messages. Our privacy contact should be a
  private address, not a public repository issue (the repository's own privacy-contact proposal says so).
- **Fit for a small team.** Strongest for live play, quick answers and a feeling of presence. Highest
  ongoing cost in attention, and the only option here with real-time moderation duty.

#### Steam community forum

- **Cost.** Free; every Steam app has a community hub with discussions, announcements, reviews and
  screenshots. **[verify]** It exists only after the app and store page exist, so it cannot open before the
  store page (GH-203) does.
- **Moderation.** The developer can moderate their own hub (delete, lock, ban from the hub), and can appoint
  community moderators. Steam's content rules apply on top. **[verify]** The team still reads and answers it,
  but a forum is asynchronous, so there is no live chat to cover. As with Discord, no vendor publishes a
  weekly hours figure; none is claimed here.
- **Code of conduct.** None in the repository. Steam's own rules apply, and the team could pin short
  community rules as a post.
- **Privacy and age.** Players post under their Steam persona, which is Steam's data. Steam accounts have
  their own age rules (13 or older in most places **[verify]**). This is the audience closest to the people
  who wishlist and buy the game. Steam also provides announcements, which can carry patch notes.
- **Fit for a small team.** Good for patch notes and support once on Steam, with the lowest moderation load of
  the chat-style options. Cannot start early.

#### GitHub Discussions

- **Cost.** Free on public repositories; a repository setting turns it on. **[verify]** The repository is
  already public (the audit that started this work found no external issue authors yet).
- **Moderation.** Maintainers moderate: categories, announcements, locking, deleting, blocking users and
  reporting abuse to GitHub. **[verify]** It is threaded and asynchronous. The repository already has
  contributor documents and a contributor licence agreement, but no code of conduct, and one would need to
  be added to give moderation something to point at.
- **Privacy and age.** Posts are public and indexed, tied to a GitHub account. GitHub's terms set a minimum
  age (13 in most places **[verify]**). Players of this game sign in with Google (Steam sign-in is built but
  switched off), not GitHub, so most players do not already have an account there. Reports about personal data must not go here, for the
  same reason the privacy-contact proposal gives for issues.
- **Fit for a small team.** Lowest overhead, same place as the code and the issues, good for patch notes,
  bug reports and a public roadmap thread. Smallest gaming audience.

#### Common to all three

- All are free at the scale of a small project **[verify]**.
- None can serve as the private support or privacy contact. That should be a private address either way.
- The game's versus chat has a per-match mute, a setting that turns chat off and a word filter, but no report
  or block feature (read from the game's chat settings; the draft terms, written 15 Nov, predate the mute and
  the filter), so a community space will see problems the game cannot yet help with.
- The channels are not exclusive. The facts above support choosing one, or combining a threaded one for patch
  notes and support with a live one for chat. This page does not choose.

#### Sources (open and confirm before relying on them)

- Discord Terms of Service: https://discord.com/terms
- Discord, enabling a Community server: https://support.discord.com/hc/en-us/articles/360047132851-Enabling-Your-Community-Server
- Discord AutoMod FAQ: https://support.discord.com/hc/en-us/articles/4421269296535-AutoMod-FAQ
- Discord Community Guidelines: https://discord.com/guidelines
- Steamworks, community documentation: https://partner.steamgames.com/doc/community
- Steam Subscriber Agreement: https://store.steampowered.com/subscriber_agreement/
- GitHub Docs, about Discussions: https://docs.github.com/en/discussions/collaborating-with-your-community-using-discussions/about-discussions
- GitHub Docs, moderating Discussions: https://docs.github.com/en/discussions/managing-discussions-for-your-community/moderating-discussions
- GitHub Terms of Service: https://docs.github.com/en/site-policy/github-terms/github-terms-of-service
- Repository facts: `docs/legal/privacy-contact-proposal.md`, `docs/legal/terms-of-use-draft.md`, `CONTRIBUTING.md`

### Dates

- M3 (milestone "EP M3 · Skirmish") 12 Feb 2027 and M4 ("EP M4 · Play with a friend") 16 Apr 2027: GH-1378
  ruling 1, and the GitHub milestone due dates agree.
- Not dated on purpose: M5 (Steam free-to-play) is a placeholder date of 25 Jun 2027 per its milestone text;
  GH-1378 ruling 2 puts sim balance in "phase 5, 10 May to 20 Jun 2027", rendered here as "late spring 2027"
  without a day. The lead may prefer the dates stated or removed.

### Ruling to page-text map (GH-1378)

| Ruling | Used for |
|---|---|
| 1 | The two dates |
| 2 | "No combat rebalancing before late spring 2027" |
| 3 | The note under that bullet (objective design and a unit that fits the cost band may proceed) |
| 4 | "Income and production on at least half the missions" |
| 5 | "A few missions where the enemy has a camp" |
| 6 | About twelve campaigns (the ownership target stands). Its first half, "paid coins buy cosmetics only at launch", was reversed on 18 Nov, so the draft's "No selling of power" bullet is gone |
| 18 Nov | "Roar coins buy units" (its money side and the twelve-campaign line superseded by the 4 Dec premium ruling; see GH-2733 below) |
| 18 Nov (scope) | "A unit bought with coins is yours in versus too" (judgement call 5, answered; standard-kit rooms stay equal; superseded 4 Dec, "Bring your brigade" is retired) |
| 7 | Launch languages (the gate A14 wishlist figure is internal and left off the page) |
| 8 | The premise line and the no-real-names rule; no store copy is written here |
| 9 | Ambience beds |
| 10 | "No third playable side", "No playable opposition sides in the campaign" |
| 11 | Informs GH-1381 only (report-only probe for new maps and sides); not stated to players |
| 12 | "Beit Sahwan II asks something of you" |

### Issues used (open on 17 Nov 2026)

- **Toward Skirmish:** GH-1388, GH-1389, GH-1390, GH-1381
- **Toward Play with a friend:** GH-1392, GH-1397
- **Campaign:** GH-1386, GH-1387, GH-1396, GH-1394, GH-1395, GH-1384, GH-1393, GH-1380, GH-1408; ruling 12 work
  (Beit Sahwan II, change in review on GH-1378)
- **Factions and commander:** GH-1382, GH-1383, GH-1391
- **Online:** GH-1399
- **Language, sound, look:** GH-1406, GH-1407, GH-1404, GH-1405, GH-1403, GH-1402, GH-1401, GH-1400
- **Getting the game out:** GH-1411, GH-1412, GH-1413, GH-1418, GH-1419, GH-1416, GH-1414, GH-1410, GH-1417,
  GH-1415
- **Left off the page as internal:** GH-1378 (rulings), GH-1379 (lead paperwork), GH-1385 (checks that cannot
  fail), GH-1409 (CI), GH-1422 (Meshy identifier), GH-1420 (this page)

### Judgement calls to confirm

1. Which issues sit under the two dated milestones is the drafter's reading of each issue's text (for
   example GH-1388 names the skirmish half of a gate). The issues do not name M3 or M4. Moving an item under
   a date is a promise, so the lead should confirm each, or collapse both sections into the undated list.
2. Ranked play (GH-1399) is phase 6 and listed as later, undated.
3. Voiced briefings (GH-1404) is a large item with no ruling; kept, undated.
4. Whether to name the languages and Steam publicly before the store page exists.
5. **Coins and matches against a person: ANSWERED, 18 Nov 2026; superseded by the premium ruling of 4 Dec
   2026,** which retired paid coins and "Bring your brigade" (see the GH-2733 re-check). The 18 Nov answer, kept
   for the record: The lead ruled (relayed by the PM):
   "coin-bought units work EVERYWHERE, PvP included; the 29 Sep 'no pay-to-win' (G7) rule is RETIRED."
   The page then said a coin-bought unit is yours in versus too. It described the mechanism as built: a friends' room whose host turns on "Bring your brigade" fields
   what each KDF player owns, coin-bought included (ruled 11 Oct, D4); a matched versus room (the default)
   fields nobody's owned kit, coins or credits alike. The lead ruled the matched-room question the same day
   (relayed by the PM): "standard-kit rooms stay EQUAL (no owned kit, coins or credits); coin-bought units
   reach PvP only through 'Bring your brigade' rooms. No code change." Nothing about it is open.
6. **Co-op and its date (added 18 Dec).** Co-op against the computer (GH-1392) sits under the 16 April date, but
   its design is not approved: the lead held it on 27 Nov, and it awaits a ruling. The date rests on that ruling.
   The lead may keep it under the date, move it to "Later", or keep it with a note.
7. **Saying "sold once" in public (added 18 Dec).** The page says only that nothing in the game is sold for
   money. Whether it should also say the game will be sold once, before a store page exists, is the lead's call
   (it is the 4 Dec premium ruling, but no player-facing text says it yet).

### Fact-check against dev, 19 Nov 2026

*For the items under the two dates, superseded by the re-check of 18 Dec above.*

Read from `origin/dev` on 19 Nov (and `origin/main`, which the live site deploys from, where it says "live"). Fixed in the page
text above: the faction names (`README.md` line 3 and its front table: "Kedem Defense Forces", "Sarim Brigades"); the KDF-versus-Sarim
sentence (three maps, `FACTION_MATCHUP_MAPS` and `WIN_MODE_FAIR_FACTION_CELLS` in `packages/net/src/config.ts`, where `points` and `flag`
are empty); the income count (GH-1386 closed on 18 Nov; 18 of the 40 mission files author `resources.income_zones`); the language
line (`data/locales/en/units.json` and `missions.json` exist, `de`, `fr` and `es-ES` are staged, `LOCALES` is English only); what
"Bring your brigade" fields (`versus.lobby.kit.hint`: upgrades and Store special units); sign-in (Steam is off, `flags.steam`); and
chat (`net.chat.mute`, `settings.chat.enabled`, `settings.chat.mask`; no report or block key).

Not changed, because where an item sits on the page is the lead's call. These "later" or dated items are already in the game, in
whole or in part, so the page as written undersells them:

| Page item | Where it stands on 19 Nov |
|---|---|
| A computer opponent in the versus lobby | Live: "Play a basic computer opponent", on the cells the coverage probe read clean (`open-cells.ts`); the commander builds where the room has an economy, defends and holds income zones (GH-1388, PR 1466; GH-1390). The three levels are data on dev with no lobby control yet (PR 1549) |
| Sarim in free play | On dev, not yet live: a side pick on `/free-play` (PR 1582) |
| Beit Sahwan II asks something of you | Live: passive play loses (PR 1483) |
| A second campaign arc of about ten missions | On dev, not yet live: Qasr Liwan and Bir Tarsha, five missions each, "The Long Ground"; GH-1396 is still open |
| Three campaign difficulty settings | Engine live; the board and deploy-screen choice is on dev, not yet live (PR 1504, PR 1548); GH-1394 is still open |
| Save and resume in the middle of a mission | Live: "Save and quit" and the Resume card (PR 1478) |
| Why did that unit die? | Live: the debrief and card line (PR 1435) |
| Performance: the Low-preset suggestion | Live for slow frames (PR 1430); the software-renderer suggestion is on dev (PR 1523) |
| Roar coins buy units | Live: "Coins buy what credits buy" (`stores.lede`); paid packs stay off (`PURCHASES_OPEN` false; both since removed under the 4 Dec premium ruling, GH-2043) |
| Crash reporting, with an opt-out | The web build already sends crash reports with an opt-out ("Anonymous usage and crash reports" in Settings); GH-1414 is the packaged build's |
| Either/or upgrade branches | Built and shipped off on dev (PR 1584, PR 1608; `BRANCHES_OPEN`) |
