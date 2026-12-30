**DRAFT for the lead and his lawyer. Not legal advice.**

# Privacy contact: the paragraph (draft)

Written 18 Nov 2026 by an AI coding assistant from the repository at `origin/dev` `e1845a77e` and the head of PR 1481 (`cl/privacy-form`, `1f4e9749d`). It replaces the 15 Nov proposal (PR 1475, `privacy-contact-proposal.md`), which the lead ruled on (C1 to C5, below). Nothing here changes the Worker or the game.

**Third draft, 18 Dec 2026:** re-checked against `dev` of 18 Dec 2026 and the head of PR 1502 on that day. A section marked **[changed 18 Dec]** differs from the second draft; `README.md` in this folder lists each change and why. The paragraph in section 2 and the names in section 5 are unchanged on `dev`: the files PR 1481 added (`privacy-request.ts`, `SECURITY.md`, `security-txt.ts`) have not changed since its head `1f4e9749d`. **Updated 22 Dec 2026 (GH-2938):** the parts marked **[changed 22 Dec]** re-checked against `dev` `48f12dd4b`. **Updated 30 Dec 2026 (GH-1417):** the parts marked **[changed 30 Dec]** re-checked against `main` `5a628ce8b`. No paragraph was reworded.

**Rule for this file:** every name, route and sentence below is copied from PR 1481 (and, for chat reports, **[changed 22 Dec]** from `dev` as GH-2249 landed it), and nothing is reworded, **except section 3**. Section 3 is a deliberate shortening for other places, and says so. If a PR's wording changes before it merges, this file must follow it, not the other way round. No email address and no legal entity are invented. Brackets mark what only the lead can supply.

---

## 1. Where things stand **[changed 18 Dec]**

- **The form has shipped.** PR 1481 merged on 23 Nov and went live with the v0.135.0 deploy of 24 Nov (PR 1760). `/privacy` now carries the paragraph in section 2, and `/privacy/request`, `SECURITY.md` and `/.well-known/security.txt` exist on `dev` and `main`.
- **C4 (no interim change)** is spent: the page kept the GitHub-issue sentence until the form shipped.
- **Migration `0007_feedback_privacy.sql` and the wording read** moved to the promotion checklist by the lead's ruling of 23 Nov on GH-1417, and the v0.135.0 deploy (PR 1760) recorded `gh1417-d1-0007`, `gh1417-privacy-read` and `gh1417-legal-read` as done.
- **[changed 30 Dec]** **PR 1502** (chat Block and Report) closed unmerged. GH-2249 rebuilt it on GH-2877's report (PRs 2928 and 2930, merged to `dev` 22 Dec; on `main` on 30 Dec). Its own `/privacy` paragraph, approved on 17 Nov, is replaced by two bullets the lead approved on 22 Dec (section 4).

## 2. The paragraph on `/privacy` (from PR 1481)

Heading "Contact and minimum age". The words "private request form" are the link to `/privacy/request`:

> Questions or requests about your data: use the private request form. What you send there is private, is read only by the person who runs Roaring Lions, and is never posted to GitHub. After 180 days it is cut down to the type of request (for example "Request: deletion"); your contact and everything else you wrote are removed.
>
> The minimum age to sign in is 16.

*Source:* PR 1481, `packages/worker/src/privacy-page.ts` (`PRIVACY_CONTACT = 'private request form'`, the `<a href="/privacy/request">` in "Contact and minimum age"; `PRIVACY_MIN_AGE = 16`; `PRIVACY_UPDATED` 2026-11-16, to be re-bumped at merge). **[changed 30 Dec]** `PRIVACY_UPDATED` is `'2026-12-27'` on `main` (pinned by `privacy-page.test.ts`); it had stayed at 16 Nov while the page changed, until PR 2928.

## 3. The same contact, short, for the terms and a store page

For `terms-of-use-draft.md` section 13, and a store page's privacy or support field. **This section is not verbatim.** It shortens the form's intro and `SECURITY.md` (for example "also work" where the form says "are also available"). It adds no promise. The lead may prefer the verbatim wording.

> **Your data.** To ask for a copy, an export, a deletion or a correction of your data, use the private request form at [GAME ADDRESS]/privacy/request. It is read only by the person who runs Roaring Lions, and it is never posted to GitHub. If you have an account, "Download my data" and "Delete my account" on the profile screen also work. How your data is kept: [GAME ADDRESS]/privacy.
>
> **Security.** To report a vulnerability, use GitHub's private vulnerability reporting: https://github.com/ilan-pinto/roaring-lions/security/advisories/new. Please do not open a public issue. The site also serves this at /.well-known/security.txt.

*Source:* the form's intro text (`packages/worker/src/privacy-request.ts`, PR 1481); `SECURITY.md` and `packages/worker/src/security-txt.ts` (`SECURITY_REPORT_URL`, PR 1481). `[GAME ADDRESS]` is `roaring-lions.pint12.workers.dev` today (`README.md`); the lead decides whether launch uses another.

## 4. The chat-report text (GH-2249, replacing PR 1502's paragraph) **[changed 22 Dec]**

PR 1502's own section, "Reports of another player's chat", did not survive. Its refresh (GH-2249) put chat reports on the report GH-2877 shipped, which names no session, map or guest, so that paragraph would no longer be true. On `/privacy` the chat now has two bullets under "Public matches, reports and queue locks", quoted here from `packages/worker/src/privacy-page.ts`. **[changed 30 Dec]** Both match `main` word for word. The lead approved both as written on 22 Dec (the commit of PR 2928 records it):

> You can report another member from a public match. A report holds the reported member's Player ID, a reason and an optional note. A report made from the chat also holds the room's last messages as your game received them: at most ten, yours included, and any you had muted or blocked, unchecked. A report holds nothing that names you: no account, no Player ID of yours, no random ID from the usage reports, no address. Only the person who runs Roaring Lions reads it, it is never posted to GitHub, nothing is done to a member automatically, and after 180 days the reported Player ID, the messages and your note are removed.
>
> Chat messages are not stored anywhere else: a room relays them and keeps none. Muting a player lasts for that room. Your block list stays in this browser and is never sent.

"The project lead" (PR 1502's phrase) is gone with it; the bullets say "the person who runs Roaring Lions", as PR 1481 does.

**One wording mismatch to settle, now three names** **[changed 22 Dec]****:** PR 1481 says "the person who runs Roaring Lions"; `/privacy` (**[changed 30 Dec]** on `main`) also says (since 15 Nov: missed by the second draft) "The Roaring Lions team" ("What the team can see"), while `SECURITY.md` says "the maintainer". They mean the same person (C3). Which phrase the page uses is the lead's choice (open question 1).

## 5. Names, routes and rules (identical everywhere)

| Thing | Exact name or route | What it does | Source |
|---|---|---|---|
| Privacy page | `/privacy`, title "How your data is kept - Roaring Lions" | What is stored, for how long; script-free, cookie-free | `packages/worker/src/privacy-page.ts` |
| Request form | `/privacy/request`, title "Privacy request - Roaring Lions", heading "Send a privacy request" | Four choices: access, export, deletion, correction. Optional display name or Player ID, details, optional contact. Needs JavaScript | `packages/worker/src/privacy-request.ts` (PR 1481) |
| Where it goes | `POST /api/feedback`, `category: "privacy"`, `source: "privacy"` | Same origin check, caps, kill switch; its own 30-a-day bucket. **[changed 30 Dec]** Past it, an address's first request of the day still lands, from a reserve of 70. No player, session or tester id; no picture or replay | PR 1481 (`feedback-meta.ts`, `feedback-ingest.ts`, `data/schemas/feedback.schema.json`); `FIRST_OF_DAY_RESERVE` |
| Who reads it | "the person who runs Roaring Lions" | The lead alone (C3), on the password-protected `/stats` feedback page. Never a GitHub issue link | PR 1481 (`feedback-page.ts`, `feedback-triage.ts`) |
| Retention | 180 days, then "cut down to the type of request" | **[changed 18 Dec]** Two steps. The contact and ids go at 180 days, with every feedback note, in the daily purge (`purgeExpired`). The text and the lead's note are cut down by the privacy trim, `purgePrivacyRequests`, which since PR 1864 (27 Nov) runs only on the cron's "retention" pass, every other day (by the count of days since 1 Jan 1970, not by calendar date; the cron runs at 03:17 UTC). So a request is cut down within just under 182 days of arriving. A first line that is not one of the four types becomes "Request" | `packages/worker/src/feedback-triage.ts`; `packages/worker/src/cron.ts` (`passOf`); `wrangler.jsonc` (`crons`) |
| Reference shown | "Sent. Your reference is FB-nnnn." | The requester's receipt | `privacy-request.ts` (PR 1481) |
| Closing it | "Close feedback" on `/stats/feedback`, or `FEEDBACK_CLOSED` | Also closes the privacy form; the form then says "This form is closed for now. Please try again later." | PR 1481 |
| Security policy | `SECURITY.md` | GitHub private vulnerability reporting; data requests go to `/privacy/request` | PR 1481 |
| security.txt | `/.well-known/security.txt` | `Contact` = the advisory URL, `Policy` = `SECURITY.md`, `Expires: 2027-10-31T00:00:00.000Z`, `Preferred-Languages: en` | `packages/worker/src/security-txt.ts` (PR 1481) |

## 6. The lead's rulings this follows (GH-1417, 16 Nov 2026)

| | Ruling |
|---|---|
| C1 | A private web form replaces the GitHub-issue sentence on `/privacy`. No email address. |
| C2 | It reuses `POST /api/feedback` with a private "privacy request" category, readable only by the lead on the password-protected `/stats`, never on GitHub. Caps, origin checks, rate limit, kill switch and purge apply. No domain or email needed. |
| C3 | The lead alone receives and answers requests, for now. |
| C4 | No interim change: the page stays as it is until the form ships. |
| C5 | Add `SECURITY.md` pointing to GitHub's private vulnerability reporting, plus a `security.txt` on the site. |

**[changed 18 Dec]** **Later rulings on GH-1417:**

| | Ruling |
|---|---|
| 23 Nov | PR 1481 merges, then PR 1502; migration 0007 and the `/privacy` wording read move to the promotion checklist. |
| 23 Nov | PR 1581 (this pack's second draft) merges as a draft; the legal read joins the promotion checklist. |
| 27 Nov | The daily cron runs two passes on alternate UTC days; the privacy trim has its own pass (PR 1864). |

**Dropped from the 15 Nov proposal:** the role addresses (`privacy@`, `legal@`, `support@`, `security@` on a game domain) and the one-line `PRIVACY_CONTACT` email change. C1 and C2 replace them.

## 7. Open questions for the lead and the lawyer

1. **One name for the reader.** "The person who runs Roaring Lions" (PR 1481), **[changed 18 Dec]** "the Roaring Lions team" (`/privacy`, "What the team can see", and **[changed 22 Dec]** the public-match lock bullet's "the team") or "the maintainer" (`SECURITY.md`)? Does the page need the operator's legal name as well ([OPERATOR LEGAL NAME], terms Q1)?
2. **Checking who is asking.** The form takes an optional display name or Player ID, and a Player ID is shown to other players. How is a deletion or access request matched to the real owner before anything is done? Options: point members to "Download my data" and "Delete my account" (which need a session); reply through the contact given and ask for proof; act only on requests made while signed in.
3. **A reply time.** The page promises none. Should it, and how long? A promise must be one the lead can keep alone (C3).
4. **No-JavaScript route.** The form says "This form needs JavaScript to send." Is another route needed for someone who cannot run it? **[changed 18 Dec]** Still open. The Discord ruling (GH-1420) names a community channel, not a privacy route, and its invite is not supplied (open PR 2729).
5. **What the 180-day trim keeps.** It keeps the request type only (or "Request" when the first line is not a type). Is that enough as a record that a request was handled? **[changed 18 Dec]** The 27 Nov ruling changed only when the trim runs.
6. **Feedback retention on `/privacy`.** The page mentions feedback only in its first paragraph. After 180 days a feedback note keeps its text and game details; the screenshot, replay, contact and ids go (`packages/worker/src/feedback-triage.ts`). Should `/privacy` say so?
7. **`security.txt` renewal.** `Expires` is 2027-10-31. Its test (in `packages/worker/src/privacy-request.test.ts`) goes red 30 days before. Who renews it?

**[changed 18 Dec]** None of the seven has a recorded answer on GH-1417 as of 18 Dec. The v0.135.0 promotion read passed the wording, not these questions.
